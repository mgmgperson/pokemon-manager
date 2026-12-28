import type sqlite3 from 'sqlite3';
import { addTourDays } from '../../../generators/tours/tourResults';
import { seasonOf } from '../championships/championship-calendar';
import { ageOn } from '../championships/championship-signups';
import { findSeasonChampionships } from '../calendar/calendar.repository';
import { stageName } from '../names';
import type { WeeklyResult } from '../weekly-matches/weekly-matches';
import {
  findComings,
  findFinals,
  findNewPokemon,
  findOverall,
  findOwnResults,
  findRanking,
  findTrainerNames,
  sendMessage,
  type Leaver,
  type MatchResult,
  type RankedTrainer,
} from './summary.repository';

// The inbox message after playing some days: the played trainer first, then the world.

const TOP = 10;
/** How many championships ahead it names. */
const AHEAD = 4;

/** How many of the trainers who left it names. */
const LEAVERS = 5;

export type OwnWeekly = WeeklyResult & { date: string };

export interface WorldBefore {
  ranking: RankedTrainer[];
  overall: number | null;
}

/** What the summary compares with; read before the first day is played. */
export async function readWorldBefore(database: sqlite3.Database, trainerId: number): Promise<WorldBefore> {
  return {
    ranking: await findRanking(database),
    overall: await findOverall(database, trainerId),
  };
}

const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const day = (date: string): string => dayFormat.format(new Date(`${date}T00:00:00.000Z`));

function ownResult(result: MatchResult, trainerId: number): string {
  const { tournament, stage_type: type, stage_participants: size, winner_score: high, loser_score: low } = result;
  const outcome = result.winner_id === trainerId ? `beat ${result.loser_name} ${high}–${low}` : `lost to ${result.winner_name} ${low}–${high}`;
  return `• ${day(result.date)}, ${tournament}, ${stageName(type, size)}: ${outcome}`;
}

function finalResult({ tournament, date, winner_birthdate: born, ...final }: MatchResult): string {
  const about = [born && String(Math.floor(ageOn(born, date))), final.winner_region].filter(Boolean).join(', ');
  return `• ${tournament}: ${final.winner_name} (${about}) beat ${final.loser_name} ${final.winner_score}–${final.loser_score}`;
}

/** The weekly matches of someone, which are not saved. */
async function weeklyLines(database: sqlite3.Database, trainerId: number, weekly: readonly OwnWeekly[]): Promise<string[]> {
  if (weekly.length === 0) return [];
  const names = await findTrainerNames(database, weekly.flatMap(({ winnerId, loserId }) => [winnerId, loserId]));
  const won = weekly.filter(({ winnerId }) => winnerId === trainerId).length;
  return [
    `Weekly matches: ${won} won, ${weekly.length - won} lost`,
    ...weekly.map(({ date, winnerId, loserId, winnerScore, loserScore }) => {
      const outcome = winnerId === trainerId ? `beat ${names.get(loserId) ?? '?'} ${winnerScore}–${loserScore}` : `lost to ${names.get(winnerId) ?? '?'} ${loserScore}–${winnerScore}`;
      return `• ${day(date)}: ${outcome}`;
    }),
  ];
}

/** A trainer's place in a ranking, or 0. */
const rankIn = (ranking: readonly RankedTrainer[], id: number): number => ranking.findIndex((trainer) => trainer.id === id) + 1;

/** How many left and joined at the season's end, and the best of those who left. */
function comingLines(left: readonly Leaver[], joined: number, before: readonly RankedTrainer[]): string[] {
  if (left.length === 0) return [];
  const best = left
    .map((trainer) => ({ ...trainer, rank: rankIn(before, trainer.id) }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, LEAVERS);
  return [
    `${left.length} trainers retired and ${joined} new ones joined. The best who retired:`,
    ...best.map(({ name, birthdate, left_on: date, rank }) => `• ${name} (${Math.floor(ageOn(birthdate, date))}), was No. ${rank}`),
  ];
}

/** Who came into the top ten and who left it. */
function topTenChanges(before: readonly RankedTrainer[], now: readonly RankedTrainer[]): string[] {
  const place = (ranking: readonly RankedTrainer[], id: number, none: string): string => {
    const rank = rankIn(ranking, id);
    return rank > 0 ? `No. ${rank}` : none;
  };
  const missing = (from: readonly RankedTrainer[], other: readonly RankedTrainer[]): RankedTrainer[] =>
    from.slice(0, TOP).filter(({ id }) => rankIn(other.slice(0, TOP), id) === 0);
  return [
    ...missing(now, before).map(({ id, name }) => `• In: ${name}, ${place(now, id, '')} (was ${place(before, id, 'new')})`),
    ...missing(before, now).map(({ id, name }) => `• Out: ${name}, ${place(now, id, 'retired')} (was ${place(before, id, 'new')})`),
  ];
}

function standing(trainerId: number, before: WorldBefore, now: readonly RankedTrainer[]): { line: string; moved: boolean } | null {
  const rank = now.findIndex(({ id }) => id === trainerId);
  const earlier = before.ranking.findIndex(({ id }) => id === trainerId);
  if (rank < 0 || earlier < 0) return null;
  const { rating } = now[rank];
  const change = Math.round(rating) - Math.round(before.ranking[earlier].rating);
  const moved = rank !== earlier || change !== 0;
  const sign = change < 0 ? '−' : '+';
  const difference = moved ? ` (was No. ${earlier + 1}, ${sign}${Math.abs(change)})` : ', no change';
  const line = `No. ${rank + 1} with ${Math.round(rating)} PWTR${difference}`;
  return { line, moved };
}

/** What the month's end changed: their overall, and any Pokemon that joined. */
async function growthLines(database: sqlite3.Database, trainerId: number, days: { from: string; to: string }, before: number | null): Promise<string[]> {
  const overall = await findOverall(database, trainerId);
  const joined = await findNewPokemon(database, days, trainerId);
  return [
    ...(overall !== null && before !== null && overall !== before ? [`Overall ${overall} (was ${before})`] : []),
    ...joined.map(({ name, level }) => `New Pokémon: ${name}, level ${level}`),
  ];
}

/** Writes the summary of the days from one morning up to another. Returns its message, or null when nothing happened. */
export async function sendSummary(
  database: sqlite3.Database,
  trainerId: number,
  days: { from: string; to: string },
  before: WorldBefore & { weekly: readonly OwnWeekly[] },
): Promise<number | null> {
  const now = await findRanking(database);
  const own = standing(trainerId, before, now);
  const ownResults = await findOwnResults(database, days, trainerId);
  const finals = await findFinals(database, days);
  const topTen = topTenChanges(before.ranking, now);
  const growth = await growthLines(database, trainerId, days, before.overall);
  const { left, joined } = await findComings(database, days);
  const weekly = await weeklyLines(database, trainerId, before.weekly);
  if ([ownResults, finals, topTen, growth, left, weekly].every(({ length }) => length === 0) && !own?.moved) return null;

  const retired = left.some(({ id }) => id === trainerId);
  const name = (await findTrainerNames(database, [trainerId])).get(trainerId) ?? '';
  const championships = await findSeasonChampionships(database, seasonOf(days.to), trainerId);
  const underWay = championships.filter(({ status }) => status === 'ongoing');
  const ahead = championships.filter(({ status }) => status === 'scheduled');
  const section = (title: string, lines: readonly string[]): string[] => (lines.length > 0 ? [[title, ...lines].join('\n')] : []);
  const body = [
    ...section(name, [
      ...(own ? [own.line] : []),
      ...growth,
      ...ownResults.map((result) => ownResult(result, trainerId)),
      ...weekly,
      ...(retired ? ['Retired. Choose Play as on another trainer’s page to go on.'] : []),
    ]),
    ...section('Champions', finals.map(finalResult)),
    ...section('Season’s end', comingLines(left, joined, before.ranking)),
    ...section(`Top ${TOP}`, topTen),
    ...section('Under way', underWay.map(({ name, ends_on: ends }) => (ends ? `• ${name}, until ${day(ends)}` : `• ${name}`))),
    ...section('Coming up', ahead.slice(0, AHEAD).map(({ name, starts_on: starts }) => `• ${name}, from ${day(starts)}`)),
  ].join('\n\n');
  const last = addTourDays(days.to, -1);
  const year = last.slice(0, 4);
  const firstYear = days.from.startsWith(year) ? '' : `, ${days.from.slice(0, 4)}`;
  const subject = last === days.from ? `${day(last)}, ${year}` : `${day(days.from)}${firstYear} to ${day(last)}, ${year}`;
  return sendMessage(database, { date: days.to, subject, body });
}
