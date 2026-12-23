import { scopeKey, type ScopeKey } from '../titleHistoryData';
import type {
  BatchChoice,
  BatchEntry,
  BatchFillTour,
  BatchPerson,
  BatchSeat,
  TourBatchOutline,
} from './tourBatchData';

export type BatchKind = 'guaranteed' | 'defence' | 'accepted';
export type Favour = 'even' | 'slight-holder' | 'slight-challenger' | 'clear-holder' | 'clear-challenger';

/** One tour lined up in the batch screen, before it is generated. */
export interface BatchRow {
  id: string;
  kind: BatchKind;
  scope: ScopeKey;
  label: string;
  holder: BatchPerson | null;
  holderOptions: BatchPerson[];
  challenger: BatchPerson | null;
  /** Why this challenger was suggested, when they came from the suggestions. */
  reason: string | null;
  /** Suggested challengers to swap in, best first. */
  suggestions: BatchChoice[];
  month: number;
  hostRegionId: number | null;
  favour: Favour;
  include: boolean;
  /** Added by "Fill the year" and not edited since. */
  filled: boolean;
}

export const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
/** The PPL began in 2027; its May playoffs leave no room for tours. */
const PPL_FIRST_YEAR = 2027;
const PPL_PLAYOFF_MONTH = 5;

export function tourMonths(year: number): number[] {
  const all = MONTHS.map((_, index) => index + 1);
  return year >= PPL_FIRST_YEAR ? all.filter((month) => month !== PPL_PLAYOFF_MONTH) : all;
}

/** Spreads default months across the year so rows do not pile into one month. */
export function defaultMonth(year: number, index: number): number {
  const months = tourMonths(year);
  return months[(index * 3 + 1) % months.length];
}

/** Earned challenges per season; accepted defences do not count. */
export function earnedLimit(scope: ScopeKey): number {
  if (scope.kind === 'elite_four') return 4;
  if (scope.kind === 'champion') return 1;
  return 2;
}

export const winnerOf = (row: BatchRow): BatchPerson | null =>
  row.kind === 'guaranteed' ? row.challenger : row.holder;

export function initialRows(outline: TourBatchOutline): BatchRow[] {
  return outline.guaranteed.map((tour, index) => ({
    id: `guaranteed-${String(index)}`,
    kind: 'guaranteed',
    scope: tour.scope,
    label: tour.label,
    holder: tour.outgoing.length === 1 ? tour.outgoing[0] : null,
    holderOptions: tour.outgoing,
    challenger: tour.challenger,
    reason: 'Took the seat this year in the reign history',
    suggestions: [],
    month: defaultMonth(outline.year, index),
    hostRegionId: tour.scope.region_id,
    favour: 'even',
    include: true,
    filled: false,
  }));
}

/** An empty defence of the seat, for the author to complete. */
export function newRow(seat: BatchSeat, month: number): BatchRow {
  return {
    id: crypto.randomUUID(),
    kind: 'defence',
    scope: seat.scope,
    label: seat.label,
    holder: seat.holders.length === 1 ? seat.holders[0] : null,
    holderOptions: seat.holders,
    challenger: null,
    reason: null,
    suggestions: seat.challengers,
    month,
    hostRegionId: seat.scope.region_id,
    favour: 'even',
    include: true,
    filled: false,
  };
}

function filledRow(tour: BatchFillTour): BatchRow {
  return {
    id: crypto.randomUUID(),
    kind: 'defence',
    scope: tour.scope,
    label: tour.label,
    holder: tour.holder,
    holderOptions: tour.holderOptions,
    challenger: tour.challenger,
    reason: tour.challenger.reason,
    suggestions: [tour.challenger, ...tour.alternatives],
    month: tour.month,
    hostRegionId: tour.scope.region_id,
    favour: 'even',
    include: true,
    filled: true,
  };
}

/** Swaps earlier untouched suggestions for new ones, leaving the author's own rows and their slots. */
export function refill(rows: readonly BatchRow[], tours: readonly BatchFillTour[]): BatchRow[] {
  const kept = rows.filter((row) => !row.filled);
  const defences = (scope: ScopeKey, from: readonly BatchRow[]): number =>
    from.filter((row) => row.kind === 'defence' && row.include && sameScope(row.scope, scope)).length;
  const next = [...kept];
  for (const tour of tours) {
    const open = tours.filter((entry) => sameScope(entry.scope, tour.scope)).length;
    const taken = kept.some(
      (row) => sameScope(row.scope, tour.scope) && row.challenger?.id === tour.challenger.id,
    );
    if (!taken && defences(tour.scope, next) < open) next.push(filledRow(tour));
  }
  return next;
}

/** What still stops a row from being generated, if anything. */
export function rowProblem(row: BatchRow): string | null {
  if (!row.holder) return 'Choose who held the seat';
  if (!row.challenger) return 'Choose a challenger';
  if (row.holder.id === row.challenger.id) return 'Holder and challenger are the same trainer';
  if (row.hostRegionId === null) return 'Choose a host region';
  return null;
}

function strength(
  row: BatchRow,
  holderId: number,
  challengerId: number,
): Pick<BatchEntry, 'relative_strength' | 'favored_trainer_id'> {
  if (row.favour === 'even') return { relative_strength: 'even', favored_trainer_id: null };
  const [level, side] = row.favour.split('-') as ['slight' | 'clear', 'holder' | 'challenger'];
  return {
    relative_strength: level,
    favored_trainer_id: side === 'holder' ? holderId : challengerId,
  };
}

export function toEntry(row: BatchRow): BatchEntry | null {
  const winner = winnerOf(row);
  if (rowProblem(row) || !row.holder || !row.challenger || !winner || row.hostRegionId === null) return null;
  return {
    scope: row.scope,
    holder_id: row.holder.id,
    challenger_id: row.challenger.id,
    winner_id: winner.id,
    month: row.month,
    host_region_id: row.hostRegionId,
    ...strength(row, row.holder.id, row.challenger.id),
  };
}

export const sameScope = (a: ScopeKey, b: ScopeKey): boolean => scopeKey(a) === scopeKey(b);
