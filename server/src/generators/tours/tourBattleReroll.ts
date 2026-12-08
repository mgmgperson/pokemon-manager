import type { TourCalendarDay } from '../../modules/competitions/tours/tour.types';
import type {
  TourBattleDraft,
  TourRecord,
  TourScore,
} from '../../modules/competitions/tours/tour.validation';
import { generateTourBattleScores } from './tourBattleScores';
import { findTourGame, tourCalendar } from './tourResults';
import { shuffleInPlace } from './tourRandom';

export const tourBattleKey = (series: number, ordinal: number): string => `${series}:${ordinal}`;

interface Reroll {
  record: TourRecord;
  calendar: TourCalendarDay[];
  locks: Set<string>;
  scores: boolean;
  random: () => number;
}

/** Shuffled winners of a series' unlocked, non-clinching battles. */
function freeWinners(
  reroll: Reroll,
  series: TourScore,
  kept: readonly TourBattleDraft[],
  winner: number,
): number[] {
  const { tour } = reroll.record;
  const total = series.wins_a + series.wins_b;
  const final = kept.find((battle) => battle.ordinal === total);
  if (final && final.winner_id !== winner)
    throw new Error('A locked clinching battle contradicts its series summary.');
  const remaining = (trainerId: number, wins: number): number =>
    wins -
    kept.filter((battle) => battle.winner_id === trainerId).length -
    Number(!final && winner === trainerId);
  const a = remaining(tour.trainer_a_id, series.wins_a);
  const b = remaining(tour.trainer_b_id, series.wins_b);
  if (a < 0 || b < 0) throw new Error('Locked battle wins contradict their series summary.');
  return shuffleInPlace(
    [...Array<number>(a).fill(tour.trainer_a_id), ...Array<number>(b).fill(tour.trainer_b_id)],
    reroll.random,
  );
}

function generatedBattle(
  reroll: Reroll,
  series: TourScore,
  ordinal: number,
  winnerId: number,
): TourBattleDraft {
  const game = findTourGame(reroll.calendar, series.ordinal, ordinal);
  const staged = reroll.record.stops.some(
    (stop) => stop.ordinal === game?.stopOrdinal && stop.scheduled_on === game.day.date,
  );
  if (!game || !staged)
    throw new Error('Supply the matching dated venue stops before generating unknown battle rows.');
  const scores = reroll.scores
    ? generateTourBattleScores(reroll.record.tour, winnerId, reroll.random)
    : null;
  return {
    series_ordinal: series.ordinal,
    ordinal,
    stop_ordinal: game.stopOrdinal,
    daily_slot: game.slot,
    winner_id: winnerId,
    score_a: scores?.score_a ?? null,
    score_b: scores?.score_b ?? null,
    source: 'generated',
  };
}

function rerollSeries(reroll: Reroll, series: TourScore): TourBattleDraft[] {
  const { tour, battles } = reroll.record;
  if (Math.max(series.wins_a, series.wins_b) !== 5 || Math.min(series.wins_a, series.wins_b) > 4) {
    throw new Error('Approve legal series summaries before rerolling battles.');
  }
  const total = series.wins_a + series.wins_b;
  const winner = series.wins_a === 5 ? tour.trainer_a_id : tour.trainer_b_id;
  const kept = battles.filter(
    (battle) =>
      battle.series_ordinal === series.ordinal &&
      reroll.locks.has(tourBattleKey(battle.series_ordinal, battle.ordinal)),
  );
  const free = freeWinners(reroll, series, kept, winner);
  const rerolled: TourBattleDraft[] = [];
  for (let ordinal = 1; ordinal <= total; ordinal += 1) {
    const known = kept.find((battle) => battle.ordinal === ordinal);
    if (known) {
      rerolled.push({ ...known });
      continue;
    }
    const winnerId = ordinal === total ? winner : free.pop();
    if (winnerId === undefined)
      throw new Error('Locked battle wins contradict their series summary.');
    rerolled.push(generatedBattle(reroll, series, ordinal, winnerId));
  }
  return rerolled;
}

/** Regenerates every unlocked battle row; locked rows are kept exactly. */
export function rerollTourBattles(
  record: TourRecord,
  locked: readonly string[],
  scores: boolean,
  random: () => number,
): TourRecord {
  const locks = new Set(locked);
  const keys = new Set(
    record.battles.map((battle) => tourBattleKey(battle.series_ordinal, battle.ordinal)),
  );
  if (locks.size !== locked.length || locked.some((key) => !keys.has(key))) {
    throw new Error('Resolve duplicate or missing locked battle rows first.');
  }
  const reroll: Reroll = {
    record,
    calendar: tourCalendar(record.tour.starts_on, record.series),
    locks,
    scores,
    random,
  };
  return { ...record, battles: record.series.flatMap((series) => rerollSeries(reroll, series)) };
}
