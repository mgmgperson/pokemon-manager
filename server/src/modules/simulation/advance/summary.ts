import type sqlite3 from 'sqlite3';
import { addTourDays } from '../../../generators/tours/tourResults';
import { seasonOf } from '../championships/championship-calendar';
import { ageOn } from '../championships/championship-signups';
import { findSeasonChampionships } from '../calendar/calendar.repository';
import { stageName } from '../names';
import {
  findFinals,
  findNewPokemon,
  findOverall,
  findOwnResults,
  findRanking,
  findRatedMatches,
  sendMessage,
  type MatchResult,
  type RankedTrainer,
} from './summary.repository';

// The inbox message after playing some days: the played trainer first, then the world.

const TOP = 10;
/** How many championships ahead it names. */
const AHEAD = 4;

export interface WorldBefore {
  ranking: RankedTrainer[];
  ratedMatches: number;
  overall: number | null;
}

/** What the summary compares with; read before the first day is played. */
export async function readWorldBefore(database: sqlite3.Database, trainerId: number): Promise<WorldBefore> {
  return {
    ranking: await findRanking(database),
    ratedMatches: await findRatedMatches(database, trainerId),
    overall: await findOverall(database, trainerId),
  };
}

const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const day = (date: string): string => dayFormat.format(new Date(`${date}T00:00:00.000Z`));

const ownName = ({ winner_id: winner, winner_name: won, loser_name: lost }: MatchResult, trainerId: number): string => (winner === trainerId ? won : lost);

function ownResult(result: MatchResult, trainerId: number): string {
  const { tournament, stage_type: type, stage_participants: size, winner_score: high, loser_score: low } = result;
  const outcome = result.winner_id === trainerId ? `beat ${result.loser_name} ${high}–${low}` : `lost to ${result.winner_name} ${low}–${high}`;
  return `• ${day(result.date)}, ${tournament}, ${stageName(type, size)}: ${outcome}`;
}

function finalResult({ tournament, date, winner_birthdate: born, ...final }: MatchResult): string {
  const about = [born && String(Math.floor(ageOn(born, date))), final.winner_region].filter(Boolean).join(', ');
  return `• ${tournament}: ${final.winner_name} (${about}) beat ${final.loser_name} ${final.winner_score}–${final.loser_score}`;
}

/** Who came into the top ten and who left it. */
function topTenChanges(before: readonly RankedTrainer[], now: readonly RankedTrainer[]): string[] {
  const rankIn = (ranking: readonly RankedTrainer[], id: number): number => ranking.findIndex((trainer) => trainer.id === id) + 1;
  const missing = (from: readonly RankedTrainer[], other: readonly RankedTrainer[]): RankedTrainer[] =>
    from.slice(0, TOP).filter(({ id }) => rankIn(other.slice(0, TOP), id) === 0);
  return [
    ...missing(now, before).map(({ id, name }) => `• In: ${name}, No. ${rankIn(now, id)} (was No. ${rankIn(before, id)})`),
    ...missing(before, now).map(({ id, name }) => `• Out: ${name}, No. ${rankIn(now, id)} (was No. ${rankIn(before, id)})`),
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
  before: WorldBefore,
): Promise<number | null> {
  const now = await findRanking(database);
  const own = standing(trainerId, before, now);
  const ownResults = await findOwnResults(database, days, trainerId);
  const finals = await findFinals(database, days);
  const topTen = topTenChanges(before.ranking, now);
  const growth = await growthLines(database, trainerId, days, before.overall);
  if (ownResults.length + finals.length + topTen.length + growth.length === 0 && !own?.moved) return null;

  // Weekly matches leave no result behind, but they explain why PWTR moved.
  const rated = await findRatedMatches(database, trainerId);
  const weekly = rated - before.ratedMatches - ownResults.length;
  // Someone without a rank, such as a retired trainer, still gets their results.
  const name = now.find(({ id }) => id === trainerId)?.name ?? (ownResults.length > 0 ? ownName(ownResults[0], trainerId) : '');
  const championships = await findSeasonChampionships(database, seasonOf(days.to), trainerId);
  const underWay = championships.filter(({ status }) => status === 'ongoing');
  const ahead = championships.filter(({ status }) => status === 'scheduled');
  const section = (title: string, lines: readonly string[]): string[] => (lines.length > 0 ? [[title, ...lines].join('\n')] : []);
  const body = [
    ...section(name, [
      ...(own ? [own.line] : []),
      ...growth,
      ...(weekly > 0 ? [`Weekly matches played: ${weekly}`] : []),
      ...ownResults.map((result) => ownResult(result, trainerId)),
    ]),
    ...section('Champions', finals.map(finalResult)),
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
