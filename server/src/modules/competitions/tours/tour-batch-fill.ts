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
  savedInYear,
  scopeLabel,
  yearsOf,
  type BatchPerson,
} from './tour-batch';
import { buildTourMatchupPage, readParticipation, type TourParticipation } from './tour-matchups';
import { readTourState, type TourState } from './tour.repository';
import { sourceRows } from './tour-title-change';

// "Fill the year": the earned challenges a region's seats still lack, with suggested
// challengers, holders and months, for the author to edit before generating.

const fillInput = z.strictObject({
  year: z.number().int().min(1900).max(2200),
  region_id: positiveIdSchema.nullable(),
});

export interface BatchChoice extends BatchPerson {
  reason: string;
}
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
const CANDIDATE_POOL = 50;

function tourMonths(year: number): number[] {
  const all = Array.from({ length: 12 }, (_, index) => index + 1);
  return year >= PPL_FIRST_YEAR ? all.filter((month) => month !== PPL_PLAYOFF_MONTH) : all;
}

interface MonthPlan {
  year: number;
  busy: Map<number, Set<number>>;
  evidence: readonly TourParticipation[];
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

/** Holders across the year: E4 defences rotate (seeded) through the seat; a title has one holder. */
function holderPool(state: TourState, scope: TitleScopeKey, year: number): BatchPerson[] {
  const rows = sourceRows(state, scope)
    .filter((row) => row.trainer_id !== null && heldDuring(row, year))
    .sort((a, b) => (yearsOf(a).start ?? 0) - (yearsOf(b).start ?? 0));
  const people = [...new Set(rows.map((row) => row.trainer_id ?? 0))].map((id) => person(state.title, id));
  if (scope.kind !== 'elite_four') return people.slice(0, 1);
  return shuffleInPlace(people, seededRandom(`batch-holders:${String(year)}:${scopeKey(scope)}`));
}

function suggestions(
  state: TourState,
  scope: TitleScopeKey,
  year: number,
  participation: readonly TourParticipation[],
): BatchChoice[] {
  const asOf = [`${String(year)}-12-31`, state.title.gameDate].sort((a, b) => a.localeCompare(b))[0];
  const seed = `batch-fill:${String(year)}:${scopeKey(scope)}`;
  const page = buildTourMatchupPage(
    state,
    {
      saveKey: state.title.saveKey,
      snapshot: state.snapshot,
      tourId: null,
      as_of: asOf,
      region_id: scope.region_id ?? state.title.regions[0].id,
      scope,
      incumbent_id: null,
      seed,
      page: 1,
      pageSize: CANDIDATE_POOL,
      reviewed_winners: [],
      confirmWinnerContext: false,
    },
    participation,
    seededRandom(seed),
  );
  return page.candidates.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    reason: candidate.reasons.slice(0, 2).join(' · '),
  }));
}

function fillScope(state: TourState, scope: TitleScopeKey, year: number, plan: MonthPlan): BatchFillTour[] {
  const guaranteed = guaranteedTours(state, scope, year);
  const saved = savedInYear(state, [scope], year, null);
  const open = EARNED_LIMITS[scope.kind] - saved.length - guaranteed.length;
  const holders = holderPool(state, scope, year);
  if (open <= 0 || !holders.length) return [];
  const used = new Set([
    ...guaranteed.map((tour) => tour.challenger.id),
    ...saved.map((tour) => tour.trainer_b_id),
  ]);
  const pool = suggestions(state, scope, year, plan.evidence).filter((choice) => !used.has(choice.id));
  return pool.slice(0, open).map((challenger, index) => {
    const holder = holders[index % holders.length];
    return {
      scope,
      label: scopeLabel(state.title, scope),
      holder,
      holderOptions: holders,
      challenger,
      alternatives: pool.filter((choice) => choice.id !== challenger.id).slice(0, ALTERNATIVES),
      month: pickMonth(plan, scope, [holder.id, challenger.id], index),
    };
  });
}

export function fillTourBatch(selected: sqlite3.Database, value: unknown): Promise<BatchFillTour[]> {
  const input = fillInput.safeParse(value);
  if (!input.success) throw new RequestError(400, 'Provide a year and a region (null for Grand)');
  const { year, region_id: regionId } = input.data;
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, null);
    if (`${String(year)}-01-01` > state.title.gameDate) {
      throw new RequestError(400, 'That year is after the save date.');
    }
    const evidence = await readParticipation(database, state.title.gameDate);
    const plan: MonthPlan = { year, busy: new Map(), evidence };
    return batchScopes(state.title, regionId).flatMap((scope) => fillScope(state, scope, year, plan));
  });
}
