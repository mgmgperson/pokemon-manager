import { scopeKey, type ScopeKey } from '../titleHistoryData';
import type {
  BatchChoice,
  BatchEntry,
  BatchFailure,
  BatchPerson,
  BatchProposalTour,
  BatchSeat,
  DraftGroup,
  DraftTour,
} from './tourBatchData';

export type BatchKind = 'change' | 'defence' | 'accepted';
export type Favour = 'even' | 'slight-holder' | 'slight-challenger' | 'clear-holder' | 'clear-challenger';

/** One tour lined up in the batch screen, before it is generated. */
export interface BatchRow {
  id: string;
  year: number;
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
  /** What to look at, until the row is edited. */
  check: string | null;
}

export const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
/** PPL season 1 began in November 2027, so its first May playoffs were in 2028. */
const FIRST_PPL_PLAYOFFS = 2028;
const PLAYOFF_MONTH = 5;
const DEFAULT_MONTH = 6;

/** Months to choose from; a drafted month is always kept in the list. */
export function tourMonths(year: number, current: number): number[] {
  return MONTHS.map((_, index) => index + 1).filter(
    (month) => month === current || year < FIRST_PPL_PLAYOFFS || month !== PLAYOFF_MONTH,
  );
}

export const winnerOf = (row: BatchRow): BatchPerson | null =>
  row.kind === 'change' ? row.challenger : row.holder;

/** One region's lined-up tours in one year. */
export interface RowGroup {
  id: string;
  year: number;
  regionId: number | null;
  saved: number;
  passed: string[];
  rows: BatchRow[];
}

function draftedRow(year: number, tour: DraftTour): BatchRow {
  return {
    id: crypto.randomUUID(),
    year,
    kind: tour.kind,
    scope: tour.scope,
    label: tour.label,
    holder: tour.holder,
    holderOptions: tour.holderOptions,
    challenger: tour.challenger,
    reason: tour.challenger.reason,
    suggestions: tour.kind === 'change' ? [] : [tour.challenger, ...tour.alternatives],
    month: tour.month,
    hostRegionId: tour.host_region_id,
    favour: 'even',
    include: tour.include,
    check: tour.check,
  };
}

export const draftedGroup = (group: DraftGroup): RowGroup => ({
  id: `${String(group.year)}:${String(group.region_id)}`,
  year: group.year,
  regionId: group.region_id,
  saved: group.saved,
  passed: group.passed,
  rows: group.tours.map((tour) => draftedRow(group.year, tour)),
});

/** An empty defence of the seat, for the author to complete. */
export function newRow(seat: BatchSeat, year: number): BatchRow {
  return {
    id: crypto.randomUUID(),
    year,
    kind: 'defence',
    scope: seat.scope,
    label: seat.label,
    holder: seat.holders.length === 1 ? seat.holders[0] : null,
    holderOptions: seat.holders,
    challenger: null,
    reason: null,
    suggestions: seat.challengers,
    month: DEFAULT_MONTH,
    hostRegionId: seat.scope.region_id,
    favour: 'even',
    include: true,
    check: null,
  };
}

/** Replaces a row. Choosing another beaten holder swaps with the title change that had them. */
export function changeRow(rows: readonly BatchRow[], next: BatchRow): BatchRow[] {
  const before = rows.find((row) => row.id === next.id);
  return rows.map((row) => {
    if (row.id === next.id) return { ...next, check: null };
    const swaps =
      next.kind === 'change' &&
      row.kind === 'change' &&
      before?.holder &&
      before.holder.id !== next.holder?.id &&
      sameScope(row.scope, next.scope) &&
      row.holder?.id === next.holder?.id &&
      row.challenger?.id !== before.holder.id;
    return swaps ? { ...row, holder: before.holder, check: null } : row;
  });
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
    year: row.year,
    scope: row.scope,
    holder_id: row.holder.id,
    challenger_id: row.challenger.id,
    winner_id: winner.id,
    month: row.month,
    host_region_id: row.hostRegionId,
    ...strength(row, row.holder.id, row.challenger.id),
  };
}

/** A trial of the lined-up tours on a copy of the save. */
export interface Preview {
  tours: BatchProposalTour[];
  failed: BatchFailure[];
  /** Row ids in the order they were sent. */
  indexes: string[];
}

/** Why the row could not be generated, if it was tried. */
function failureOf(row: BatchRow, preview: Preview | null): string | null {
  const index = preview?.indexes.indexOf(row.id) ?? -1;
  return preview?.failed.find((entry) => entry.index === index)?.reason ?? null;
}

function previewText(row: BatchRow, preview: Preview | null): string {
  if (!preview) return '';
  const index = preview.indexes.indexOf(row.id);
  if (index < 0) return '';
  const tour = preview.tours.find((entry) => entry.index === index);
  if (!tour) return '';
  const notes = tour.notes.length ? ` · ${tour.notes.join('; ')}` : '';
  return `${tour.starts_on} → ${tour.ends_on ?? '?'} · ${tour.host} · ${tour.series} · ${tour.winner} wins${notes}`;
}

interface RowNote {
  text: string;
  color: 'error' | 'warning.main' | 'text.secondary';
}

/** The line under a row: what stops it, else what to look at, else how the trial went. */
export function rowNote(row: BatchRow, preview: Preview | null): RowNote | null {
  const problem = row.include ? (rowProblem(row) ?? failureOf(row, preview)) : null;
  if (problem) return { text: problem, color: 'error' };
  if (row.check) return { text: row.check, color: 'warning.main' };
  const text = previewText(row, preview);
  return text ? { text, color: 'text.secondary' } : null;
}

/** Whether the row still needs the author. */
export function needsLook(row: BatchRow, preview: Preview | null): boolean {
  const note = rowNote(row, preview);
  return note !== null && note.color !== 'text.secondary';
}

export const sameScope = (a: ScopeKey, b: ScopeKey): boolean => scopeKey(a) === scopeKey(b);
