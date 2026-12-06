import { tourCalendar } from './tourResults';
import { generateTourBattleScores } from './tourBattleScores';
import type { TourRecord } from '../../modules/competitions/tours/tour.types';

export const tourBattleKey = (series: number, ordinal: number): string => `${series}:${ordinal}`;

export function rerollTourBattles(
  record: TourRecord,
  locked: readonly string[],
  scores: boolean,
  random: () => number,
): TourRecord {
  const calendar = tourCalendar(record.tour.starts_on, record.series),
    locks = new Set(locked);
  if (
    locks.size !== locked.length ||
    locked.some(
      (key) =>
        !record.battles.some(
          (battle) => tourBattleKey(battle.series_ordinal, battle.ordinal) === key,
        ),
    )
  )
    throw new Error('Resolve duplicate or missing locked battle rows first.');
  const battles: TourRecord['battles'] = [];
  for (const series of record.series) {
    const total = series.wins_a + series.wins_b;
    if (Math.max(series.wins_a, series.wins_b) !== 5 || Math.min(series.wins_a, series.wins_b) > 4)
      throw new Error('Approve legal series summaries before rerolling battles.');
    const winner = series.wins_a === 5 ? record.tour.trainer_a_id : record.tour.trainer_b_id;
    const kept = record.battles.filter(
      (battle) =>
        battle.series_ordinal === series.ordinal &&
        locks.has(tourBattleKey(battle.series_ordinal, battle.ordinal)),
    );
    const final = kept.find((battle) => battle.ordinal === total);
    if (final && final.winner_id !== winner)
      throw new Error('A locked clinching battle contradicts its series summary.');
    const a =
      series.wins_a -
      kept.filter((battle) => battle.winner_id === record.tour.trainer_a_id).length -
      Number(!final && winner === record.tour.trainer_a_id);
    const b =
      series.wins_b -
      kept.filter((battle) => battle.winner_id === record.tour.trainer_b_id).length -
      Number(!final && winner === record.tour.trainer_b_id);
    if (a < 0 || b < 0) throw new Error('Locked battle wins contradict their series summary.');
    const free = [
      ...(Array(a).fill(record.tour.trainer_a_id) as number[]),
      ...(Array(b).fill(record.tour.trainer_b_id) as number[]),
    ];
    for (let index = free.length - 1; index > 0; index--) {
      const selected = Math.floor(random() * (index + 1));
      [free[index], free[selected]] = [free[selected], free[index]];
    }
    for (let ordinal = 1; ordinal <= total; ordinal++) {
      const known = kept.find((battle) => battle.ordinal === ordinal);
      if (known) {
        battles.push({ ...known });
        continue;
      }
      const day = calendar.find(
        (day) =>
          day.series_ordinal === series.ordinal &&
          day.games.some((game) => game.ordinal === ordinal),
      )!;
      if (
        !record.stops.some(
          (stop) => stop.ordinal === day.stop_ordinal && stop.scheduled_on === day.date,
        )
      )
        throw new Error(
          'Supply the matching dated venue stops before generating unknown battle rows.',
        );
      const winnerId = ordinal === total ? winner : free.pop()!;
      const generated = scores ? generateTourBattleScores(record.tour, winnerId, random) : null;
      battles.push({
        series_ordinal: series.ordinal,
        ordinal,
        stop_ordinal: day.stop_ordinal!,
        daily_slot: day.games.find((game) => game.ordinal === ordinal)!.daily_slot,
        winner_id: winnerId,
        score_a: generated?.score_a ?? null,
        score_b: generated?.score_b ?? null,
        source: 'generated',
      });
    }
  }
  return { ...record, battles };
}
