import type { TitleKind } from '../title-history/title-history.types';
import {
  LineProblem,
  MONTHS,
  parseSeries,
  parseTourLine,
  type SeasonParse,
  type SeasonTour,
  type TourDayResult,
} from './season-events';

// Parsers for the author's older tour notes, producing the same tours as the season files.

const DAY_RESULT = /^(\d)-(\d)$/;
const PARTS = ['I', 'II', 'III', 'IV'];
const PERSON_VERSUS = ' - vs. ';
const RECORD = ' (Record:';
const DUBBED = '(dubbed ';
const TITLE_LABELS: Readonly<Record<string, TitleKind>> = { E4: 'elite_four', Champion: 'champion' };
const SERIES_TO_WIN_TOUR = 2;

function monthNumber(token: string): number {
  const name = token.toLowerCase();
  const index = name.length >= 3 ? MONTHS.findIndex((month) => month.startsWith(name)) : -1;
  if (index < 0) throw new LineProblem(`Unknown month "${token}"`);
  return index + 1;
}

type LineSource = Pick<SeasonTour, 'file' | 'line' | 'text'>;

function record(parse: SeasonParse, source: LineSource, run: () => SeasonTour): void {
  try {
    parse.tours.push(run());
  } catch (error) {
    if (!(error instanceof LineProblem)) throw error;
    parse.problems.push({ ...source, message: error.message });
  }
}

/**
 * `Tours.txt`: "2030 Aug - Holder Name vs. Challenger Name, 2-1 (5-4 4-5 5-3), E4" under a
 * "<Region>:" heading. Lines in the per-person format are left to `parsePeopleTours`.
 */
export function parseTourList(file: string, contents: string): SeasonParse {
  const parse: SeasonParse = { tours: [], problems: [] };
  let region: string | null = null;
  contents.split(/\r?\n/).forEach((raw, index) => {
    const text = raw.trim();
    const heading = /^([A-Za-z]+):$/.exec(text);
    if (heading) {
      region = heading[1];
      return;
    }
    const dash = text.indexOf(' - ');
    const head = text.slice(0, dash).split(' ');
    if (dash < 0 || head.length !== 2 || !/^\d{4}$/.test(head[0])) return;
    const headingRegion = region;
    record(parse, { file, line: index + 1, text }, () => {
      if (headingRegion === null) throw new LineProblem('No region heading above this line');
      const at = { file, line: index + 1, year: Number(head[0]), month: monthNumber(head[1]) };
      const body = text.slice(dash + 3);
      const comma = body.lastIndexOf(',');
      const label = body.slice(comma + 1).trim();
      const line = `${headingRegion}: ${body.slice(0, comma)}, ${headingRegion} ${label}`;
      return { ...parseTourLine(line, at), text };
    });
  });
  return parse;
}

interface PersonEntry {
  subject: string;
  line: number;
  text: string;
  days: string[];
}

interface TitleOfEntry {
  kind: TitleKind;
  region: string;
  /** The subject challenges for the title rather than defending it. */
  challenge: boolean;
}

/** "for the Sinnoh E4 Title", "Sinnoh Champion Defense", "Grand Champion Defense"; else a friendly. */
function titleOf(purpose: string): TitleOfEntry | null {
  const words = purpose.split(' ');
  const challenge = words.length === 5 && words[0] === 'for' && words[1] === 'the' && words[4] === 'Title';
  const defence = words.length === 3 && words[2] === 'Defense';
  if (!challenge && !defence) return null;
  const [region, label] = challenge ? [words[2], words[3]] : [words[0], words[1]];
  if (region === 'Grand') {
    if (label !== 'Champion') throw new LineProblem(`Unknown title "${purpose}"`);
    return { kind: 'grand_champion', region, challenge };
  }
  if (!(label in TITLE_LABELS)) throw new LineProblem(`Unknown title "${purpose}"`);
  return { kind: TITLE_LABELS[label], region, challenge };
}

/** "Day 3: Venue (89k), City (1-1)[, Series (1-0)]" from the subject's side; null if unfinished. */
function parseDays(lines: readonly string[]): TourDayResult[] | null {
  if (lines.length === 0) return null;
  const days: TourDayResult[] = [];
  for (const text of lines) {
    const body = text.slice(text.indexOf(':') + 1).trim();
    if (!body) return null;
    if (body === 'Break Day') continue;
    const [venuePart, cityPart = ''] = body.split(', ');
    // A day may omit the city: "Stade Lumiosa (100k), (1-1)".
    const open = cityPart.lastIndexOf('(');
    const result = open < 0 ? null : DAY_RESULT.exec(cityPart.slice(open + 1, -1));
    const venueEnd = venuePart.lastIndexOf(' (');
    if (!result || venueEnd < 0) throw new LineProblem(`Unreadable day "${text}"`);
    days.push({
      venue: venuePart.slice(0, venueEnd).trim(),
      city: cityPart.slice(0, open).trim(),
      wins_a: Number(result[1]),
      wins_b: Number(result[2]),
    });
  }
  return days;
}

const flipped = <T extends { wins_a: number; wins_b: number }>(entry: T): T => ({
  ...entry,
  wins_a: entry.wins_b,
  wins_b: entry.wins_a,
});

/**
 * Whether the recorded days can be stored as played: they add up to the series scores and keep
 * the two-battles-a-day cadence, with only a series' last day holding one.
 */
function daysFitSeries(days: readonly TourDayResult[], series: SeasonTour['series']): boolean {
  const games = days.map((day) => day.wins_a + day.wins_b);
  let day = 0;
  for (const score of series) {
    let left = score.wins_a + score.wins_b;
    let a = 0;
    while (left > 0 && day < games.length) {
      if (games[day] !== Math.min(2, left)) return false;
      left -= games[day];
      a += days[day].wins_a;
      day += 1;
    }
    if (left !== 0 || a !== score.wins_a) return false;
  }
  return day === games.length;
}

interface EntryHead {
  year: number;
  month: number;
  part: number | null;
}

/** "2024 January II (36-0)". */
function entryHead(head: string): EntryHead {
  const tokens = head.split(' ');
  const part = tokens.length === 4 ? PARTS.indexOf(tokens[2]) + 1 : null;
  if (!/^\d{4}$/.test(tokens[0]) || part === 0 || tokens.length < 3 || tokens.length > 4) {
    throw new LineProblem(`Unreadable date "${head}"`);
  }
  return { year: Number(tokens[0]), month: monthNumber(tokens[1]), part };
}

interface EntryBody {
  opponent: string;
  host: string;
  won: boolean;
  scores: string;
  purpose: string;
  nickname: string | null;
}

/** "Opponent Name, Host (W, 5-3 5-2), Purpose (dubbed Nickname)". */
function entryBody(body: string): EntryBody {
  const open = body.indexOf(' (');
  const close = body.indexOf(')', open);
  const comma = body.lastIndexOf(',', open);
  const outcome = body.slice(open + 2, open + 5);
  if (open < 0 || close < 0 || comma < 0 || (outcome !== 'W, ' && outcome !== 'L, ')) {
    throw new LineProblem('Expected "Opponent, Host (W, scores), purpose"');
  }
  let purpose = body.slice(close + 1).replace(/^,/, '').trim();
  let nickname: string | null = null;
  const dubbed = purpose.indexOf(DUBBED);
  if (dubbed >= 0) {
    nickname = purpose.slice(dubbed + DUBBED.length, purpose.lastIndexOf(')')).trim();
    purpose = purpose.slice(0, dubbed).trim();
  }
  return {
    opponent: body.slice(0, comma).trim(),
    host: body.slice(comma + 1, open).trim(),
    won: outcome === 'W, ',
    scores: body.slice(open + 5, close),
    purpose: purpose.replace(/[“”"]/g, ''),
    nickname,
  };
}

function personTour(file: string, entry: PersonEntry): SeasonTour {
  const split = entry.text.indexOf(PERSON_VERSUS);
  const head = entryHead(entry.text.slice(0, split));
  const body = entryBody(entry.text.slice(split + PERSON_VERSUS.length));
  const subjectSeries = parseSeries(body.scores);
  const seriesWon = subjectSeries.filter((score) => score.wins_a > score.wins_b).length;
  if ((seriesWon === SERIES_TO_WIN_TOUR) !== body.won) throw new LineProblem('Series scores contradict W/L');
  const title = titleOf(body.purpose);
  const subjectIsA = !title?.challenge;
  const days = parseDays(entry.days);
  const series = subjectIsA ? subjectSeries : subjectSeries.map(flipped);
  const ownDays = days && (subjectIsA ? days : days.map(flipped));
  return {
    file,
    line: entry.line,
    text: entry.text,
    ...head,
    region: title?.region ?? body.host,
    holder: subjectIsA ? entry.subject : body.opponent,
    challenger: subjectIsA ? body.opponent : entry.subject,
    kind: title?.kind ?? null,
    host: title && title.kind !== 'grand_champion' ? null : body.host,
    series,
    nickname: body.nickname,
    days: ownDays,
    dayResults: ownDays !== null && daysFitSeries(ownDays, series),
  };
}

/**
 * `People:Tours.txt`: under "Name (Record: …)", entries like "2017 April (1-0) - vs. Opponent,
 * Host (W, 5-2 5-1), for the Sinnoh E4 Title", each optionally followed by its "Day N:" lines.
 */
export function parsePeopleTours(file: string, contents: string): SeasonParse {
  const entries: PersonEntry[] = [];
  let subject: string | null = null;
  let entry: PersonEntry | null = null;
  contents.split(/\r?\n/).forEach((raw, index) => {
    const text = raw.trim();
    if (text.includes(RECORD)) {
      subject = text.slice(0, text.indexOf(RECORD)).trim();
      entry = null;
    } else if (subject !== null && /^\d{4} /.test(text) && text.includes(PERSON_VERSUS)) {
      entry = { subject, line: index + 1, text, days: [] };
      entries.push(entry);
    } else if (entry !== null && text.startsWith('Day ')) {
      entry.days.push(text);
    } else if (text) {
      entry = null;
    }
  });
  const parse: SeasonParse = { tours: [], problems: [] };
  for (const found of entries) record(parse, { file, line: found.line, text: found.text }, () => personTour(file, found));
  return parse;
}
