import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { shuffleInPlace } from '../../../generators/tours/tourRandom';
import { RequestError } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { positiveIdSchema, scopeKey } from '../title-history/title-history.validation';
import {
  batchScopes,
  guaranteedTours,
  heldDuring,
  person,
  rowsAbove,
  savedInYear,
  scopeLabel,
  yearsOf,
  type BatchPerson,
} from './tour-batch';
import { readParticipation, type TourParticipation } from './tour-matchups';
import { seatSuggestions, type BatchChoice } from './tour-batch-suggestions';
import { readTourState, type TourState } from './tour.repository';
import { droppedInto } from './tour-seat-moves';
import { sourceRows } from './tour-title-change';

// "Fill the year": the earned challenges a region's seats still lack, with suggested
// challengers, holders and months, for the author to edit before generating.

const fillInput = z.strictObject({
  year: z.number().int().min(1900).max(2200),
  region_id: positiveIdSchema.nullable(),
  /** Off: the year's own conference winners are only offered as alternatives. */
  recent_winners: z.boolean().default(true),
});

export interface BatchFillTour {
  scope: TitleScopeKey;
  label: string;
  holder: BatchPerson;
  holderOptions: BatchPerson[];
  challenger: BatchChoice;
  /** The seat's other suggested challengers, best first, for quick swaps. */
  alternatives: BatchChoice[];
  month: number;
}

/** Earned challenges per seat and season (WORLD.md, title challenge cycle). */
const EARNED_LIMITS: Record<TitleScopeKey['kind'], number> = {
  elite_four: 4,
  champion: 1,
  grand_champion: 2,
};
/** The PPL began in 2027; its May playoffs leave no room for tours. */
const PPL_FIRST_YEAR = 2027;
const PPL_PLAYOFF_MONTH = 5;
const ALTERNATIVES = 10;

function tourMonths(year: number): number[] {
  const all = Array.from({ length: 12 }, (_, index) => index + 1);
  return year >= PPL_FIRST_YEAR ? all.filter((month) => month !== PPL_PLAYOFF_MONTH) : all;
}

interface MonthPlan {
  year: number;
  busy: Map<number, Set<number>>;
  evidence: readonly TourParticipation[];
  recentWinners: boolean;
}

/**
 * The month after the challenger's latest qualifying win that year, else a spread month, moved
 * on until neither trainer has another tour that month.
 */
function pickMonth(plan: MonthPlan, scope: TitleScopeKey, pair: [number, number], index: number): number {
  const months = tourMonths(plan.year);
  const wins = plan.evidence.filter(
    (row) =>
      row.winner === 1 &&
      row.trainer_id === pair[1] &&
      (scope.region_id === null || row.region_id === scope.region_id) &&
      row.on_date.startsWith(`${String(plan.year)}-`),
  );
  const latest = wins.map((row) => Number(row.on_date.slice(5, 7))).sort((a, b) => b - a).at(0);
  const wanted = latest !== undefined && latest < 12 ? latest + 1 : months[(index * 3 + 1) % months.length];
  const start = Math.max(0, months.findIndex((month) => month >= wanted));
  const busy = (month: number): boolean => pair.some((id) => plan.busy.get(id)?.has(month));
  const chosen =
    [...months.slice(start), ...months.slice(0, start)].find((month) => !busy(month)) ?? months[start];
  for (const id of pair) plan.busy.set(id, new Set([...(plan.busy.get(id) ?? []), chosen]));
  return chosen;
}

interface HolderPool {
  /** Suggested defenders: E4 defences rotate (seeded) through the seat; a title has one holder. */
  defenders: BatchPerson[];
  /** Everyone holding the seat that year, for the author to choose from. */
  options: BatchPerson[];
}

/** Trainers who only dropped into the seat that year are options, not suggested defenders. */
function holderPool(state: TourState, scope: TitleScopeKey, year: number): HolderPool {
  const seat = sourceRows(state, scope);
  const above = rowsAbove(state, scope);
  const held = seat
    .filter((row) => row.trainer_id !== null && heldDuring(row, year))
    .sort((a, b) => (yearsOf(a).start ?? 0) - (yearsOf(b).start ?? 0));
  const people = (rows: typeof held): BatchPerson[] =>
    [...new Set(rows.map((row) => row.trainer_id ?? 0))].map((id) => person(state.title, id));
  const settled = people(held.filter((row) => !droppedInto(row, seat, above, year)));
  const everyone = people(held);
  const defenders = settled.length ? settled : everyone;
  if (scope.kind !== 'elite_four') {
    const holder = defenders.slice(0, 1);
    return { defenders: holder, options: holder };
  }
  shuffleInPlace(defenders, seededRandom(`batch-holders:${String(year)}:${scopeKey(scope)}`));
  const known = new Set(defenders.map((holder) => holder.id));
  return { defenders, options: [...defenders, ...everyone.filter((holder) => !known.has(holder.id))] };
}

function fillScope(state: TourState, scope: TitleScopeKey, year: number, plan: MonthPlan): BatchFillTour[] {
  const guaranteed = guaranteedTours(state, scope, year);
  const saved = savedInYear(state, [scope], year, null);
  const open = EARNED_LIMITS[scope.kind] - saved.length - guaranteed.length;
  const { defenders, options } = holderPool(state, scope, year);
  if (open <= 0 || !defenders.length) return [];
  const used = new Set([
    ...guaranteed.map((tour) => tour.challenger.id),
    ...saved.map((tour) => tour.trainer_b_id),
  ]);
  const pool = seatSuggestions(state, scope, year, plan.evidence).filter((choice) => !used.has(choice.id));
  const picks = pool.filter((choice) =>
    choice.recent_winner ? plan.recentWinners : choice.standing === 'available',
  );
  return picks.slice(0, open).map((challenger, index) => {
    const holder = defenders[index % defenders.length];
    return {
      scope,
      label: scopeLabel(state.title, scope),
      holder,
      holderOptions: options,
      challenger,
      alternatives: pool.filter((choice) => choice.id !== challenger.id).slice(0, ALTERNATIVES),
      month: pickMonth(plan, scope, [holder.id, challenger.id], index),
    };
  });
}

export function fillTourBatch(selected: sqlite3.Database, value: unknown): Promise<BatchFillTour[]> {
  const input = fillInput.safeParse(value);
  if (!input.success) throw new RequestError(400, 'Provide a year and a region (null for Grand)');
  const { year, region_id: regionId, recent_winners: recentWinners } = input.data;
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, null);
    if (`${String(year)}-01-01` > state.title.gameDate) {
      throw new RequestError(400, 'That year is after the save date.');
    }
    const evidence = await readParticipation(database, state.title.gameDate);
    const plan: MonthPlan = { year, busy: new Map(), evidence, recentWinners };
    return batchScopes(state.title, regionId).flatMap((scope) => fillScope(state, scope, year, plan));
  });
}
