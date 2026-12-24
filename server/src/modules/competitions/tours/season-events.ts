import type { TitleKind } from '../title-history/title-history.types';

/** One playing day of a tour as the author recorded it, from trainer A's side. */
export interface TourDayResult {
  venue: string;
  city: string;
  wins_a: number;
  wins_b: number;
}

/** One tour line of an author season file, from the holder's (trainer A's) side. */
export interface SeasonTour {
  file: string;
  line: number;
  text: string;
  year: number;
  month: number;
  /** Region label before the colon; "Grand" for Grand Champion tours. */
  region: string;
  holder: string;
  challenger: string;
  /** Null for a friendly: nothing is at stake and trainer A is not a holder. */
  kind: TitleKind | null;
  /** Host region named in the line, for Grand tours and friendlies. */
  host: string | null;
  series: { wins_a: number; wins_b: number }[];
  nickname: string | null;
  /** Each playing day in order, when the author recorded the route. */
  days: TourDayResult[] | null;
  /** False when the recorded day results cannot be stored, so only the route is used. */
  dayResults: boolean;
  /** The month's numbered part ("January II"), so the tour starts early in its month. */
  part: number | null;
}

export interface SeasonProblem {
  file: string;
  line: number;
  text: string;
  message: string;
}

export interface SeasonParse {
  tours: SeasonTour[];
  problems: SeasonProblem[];
}

export const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const BATTLES_TO_WIN_SERIES = 5;
export const SERIES_TO_WIN_TOUR = 2;
const SECTION = /^\s*([A-Za-z]+) Tours:(.*)$/;
const RESULT = /^(\d)-(\d)$/;
const VERSUS = / vs\.? /;
const SCOPE_LABELS: Readonly<Record<string, TitleKind>> = {
  E4: 'elite_four',
  Champ: 'champion',
  Champion: 'champion',
};

/** A season line that cannot be imported, with the reason shown to the author. */
export class LineProblem extends Error {}

/** The first year of a season file named like "2035-36 Events.txt". */
export function seasonStartYear(fileName: string): number | null {
  const match = /(\d{4})-\d{2} Events\.txt$/.exec(fileName);
  return match ? Number(match[1]) : null;
}

interface TourFields {
  region: string;
  holder: string;
  challenger: string;
  result: [number, number];
  scores: string;
  rest: string;
}

/** Splits "Region: Holder vs. Challenger, 2-1 (5-4 4-5 5-3), Title" without backtracking regexes. */
function tourFields(text: string): TourFields {
  const colon = text.indexOf(':');
  const open = text.indexOf('(');
  const close = text.indexOf(')', open);
  if (colon < 0 || open < colon || close < open) throw new LineProblem('Not a tour line');
  const before = text.slice(colon + 1, open);
  const comma = before.lastIndexOf(',');
  const names = before.slice(0, comma).split(VERSUS);
  const result = RESULT.exec(before.slice(comma + 1).trim());
  if (comma < 0 || names.length !== 2 || !result) throw new LineProblem('Not a tour line');
  return {
    region: text.slice(0, colon).trim(),
    holder: names[0].trim(),
    challenger: names[1].trim(),
    result: [Number(result[1]), Number(result[2])],
    scores: text.slice(open + 1, close),
    rest: text.slice(close + 1),
  };
}

export function parseSeries(scores: string): SeasonTour['series'] {
  return scores
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((token) => {
      const match = RESULT.exec(token);
      if (!match) throw new LineProblem(`Unreadable series score "${token}"`);
      const [wins_a, wins_b] = [Number(match[1]), Number(match[2])];
      if (Math.max(wins_a, wins_b) !== BATTLES_TO_WIN_SERIES || wins_a === wins_b) {
        throw new LineProblem(`Series score ${token} has no winner at ${String(BATTLES_TO_WIN_SERIES)}`);
      }
      return { wins_a, wins_b };
    });
}

function checkSeries(series: SeasonTour['series'], result: [number, number]): void {
  const holderSeries = series.filter((entry) => entry.wins_a > entry.wins_b).length;
  const tally = `${String(holderSeries)}-${String(series.length - holderSeries)}`;
  const stated = `${String(result[0])}-${String(result[1])}`;
  if (tally !== stated) throw new LineProblem(`Series scores give ${tally}, not ${stated}`);
  if (Math.max(...result) !== SERIES_TO_WIN_TOUR) throw new LineProblem('Nobody reached two series');
}

interface ScopeFields {
  kind: TitleKind;
  host: string | null;
}

/** The title token ("Unova E4", "Grand Champ") and, for Grand tours, an optional host region. */
function scopeFields(region: string, rest: string): ScopeFields {
  const tokens = rest
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  const titles = tokens
    .map((token) => token.split(/\s+/))
    .filter((words) => words.length === 2 && words[1] in SCOPE_LABELS);
  if (titles.length !== 1) throw new LineProblem(`Expected one title such as "Unova E4", got "${rest.trim()}"`);
  const [scopeRegion, label] = titles[0];
  const others = tokens.filter((token) => token !== titles[0].join(' '));
  if (others.length > (scopeRegion === 'Grand' ? 1 : 0)) {
    throw new LineProblem(`Unexpected extra fields "${others.join(', ')}"`);
  }
  if (scopeRegion !== region) {
    throw new LineProblem(`Title region ${scopeRegion} differs from line region ${region}`);
  }
  if (scopeRegion !== 'Grand') return { kind: SCOPE_LABELS[label], host: null };
  if (label === 'E4') throw new LineProblem('Grand tours contest the Grand Champion title');
  return { kind: 'grand_champion', host: others[0] ?? null };
}

export interface LineContext {
  file: string;
  line: number;
  year: number;
  month: number;
}

export function parseTourLine(text: string, at: LineContext): SeasonTour {
  const fields = tourFields(text.trim());
  const series = parseSeries(fields.scores);
  checkSeries(series, fields.result);
  const scope = scopeFields(fields.region, fields.rest);
  const { region, holder, challenger } = fields;
  return {
    ...at,
    text: text.trim(),
    region,
    holder,
    challenger,
    ...scope,
    series,
    nickname: null,
    days: null,
    dayResults: false,
    part: null,
  };
}

/** Tour lines under "<Month> Tours:" headings, up to the next blank line. */
export function parseSeasonEvents(file: string, contents: string): SeasonParse {
  const startYear = seasonStartYear(file);
  const parse: SeasonParse = { tours: [], problems: [] };
  if (startYear === null) {
    parse.problems.push({ file, line: 0, text: '', message: 'File name lacks a "YYYY-YY" season' });
    return parse;
  }
  let month: number | null = null;
  contents.split(/\r?\n/).forEach((text, index) => {
    const section = SECTION.exec(text);
    if (section) {
      const found = MONTHS.indexOf(section[1].toLowerCase());
      month = found >= 0 && !/^none$/i.test(section[2].trim()) ? found + 1 : null;
      return;
    }
    if (!text.trim()) month = null;
    if (month === null || !text.trim() || /^\s*none\s*$/i.test(text)) return;
    const year = month >= 11 ? startYear : startYear + 1;
    const at = { file, line: index + 1, year, month };
    try {
      parse.tours.push(parseTourLine(text, at));
    } catch (error) {
      if (!(error instanceof LineProblem)) throw error;
      parse.problems.push({ file, line: at.line, text, message: error.message });
    }
  });
  return parse;
}
