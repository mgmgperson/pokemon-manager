import type { TitleScopeKey } from '../title-history/title-history.types';
import { isTitleDate, scopeKey, type ReignDraft } from '../title-history/title-history.validation';
import { reignYears } from '../title-history/title-history.years';
import { droppedInto, movedUp, titleAbove } from './tour-seat-moves';

// Who holds a seat in which month of a year. The reign history mostly gives years only, so the
// months come from the title changes: saved tours, and the ones being lined up.

/** A title changing hands in one month; exact dates count as a fraction of the month. */
export interface SeatChange {
  year: number;
  month: number;
  scope: TitleScopeKey;
  winnerId: number;
  loserId: number | null;
}

export type SeatRows = (scope: TitleScopeKey) => readonly ReignDraft[];

/** The reign history with the title changes that date it. */
export interface Timeline {
  rows: SeatRows;
  changes: readonly SeatChange[];
}

const DAYS_PER_MONTH = 32;
/** Before January and after December. */
export const YEAR_START = 0;
export const YEAR_END = 13;

/** The month of a date, with the day as its fraction. */
export const monthOf = (date: string): number =>
  Number(date.slice(5, 7)) + Number(date.slice(8, 10)) / DAYS_PER_MONTH;

export const startYear = (row: ReignDraft): number | undefined => reignYears(row).starts_year;
export const endYear = (row: ReignDraft): number | undefined => reignYears(row).ends_year;

const sameScope = (a: TitleScopeKey, b: TitleScopeKey): boolean => scopeKey(a) === scopeKey(b);

/** The nth change of a year belongs to the trainer's nth reign starting (or ending) that year. */
function nthMonth(
  row: ReignDraft,
  siblings: readonly ReignDraft[],
  changes: readonly SeatChange[],
): number | undefined {
  const months = changes.map((change) => change.month).sort((a, b) => a - b);
  return months.at(siblings.indexOf(row));
}

export interface SeatSpan {
  from: number;
  to: number;
  /** The history says it started or ended this year, but no title change tells when. */
  unknown: boolean;
}

/** The part of a year a reign covers, or null when it lies outside the year. */
export function seatSpan(
  { rows, changes }: Timeline,
  scope: TitleScopeKey,
  row: ReignDraft,
  year: number,
): SeatSpan | null {
  const start = startYear(row);
  const end = endYear(row);
  if (start === undefined || start > year || (end !== undefined && end < year)) return null;
  const seat = rows(scope);
  const aboveScope = titleAbove(scope);
  const above = aboveScope ? rows(aboveScope) : [];
  const id = row.trainer_id;
  const own = seat.filter((other) => other.trainer_id === id);
  const inYear = changes.filter((change) => change.year === year);
  const here = inYear.filter((change) => sameScope(change.scope, scope));
  const higher = inYear.filter((change) => aboveScope !== null && sameScope(change.scope, aboveScope));
  let from: number | undefined = YEAR_START;
  let to: number | undefined = YEAR_END;
  if (start === year) {
    const dropped = (other: ReignDraft): boolean => droppedInto(other, seat, above, year);
    const starting = own.filter((other) => startYear(other) === year && dropped(other) === dropped(row));
    const causes = dropped(row)
      ? higher.filter((change) => change.loserId === id)
      : here.filter((change) => change.winnerId === id);
    from = isTitleDate(row.starts_on) ? monthOf(row.starts_on) : nthMonth(row, starting, causes);
  }
  if (end === year) {
    const promoted = (other: ReignDraft): boolean => movedUp(other, above, year);
    const ending = own.filter((other) => endYear(other) === year && promoted(other) === promoted(row));
    const causes = promoted(row)
      ? higher.filter((change) => change.winnerId === id)
      : here.filter((change) => change.loserId === id);
    to = row.ends_on !== null && isTitleDate(row.ends_on) ? monthOf(row.ends_on) : nthMonth(row, ending, causes);
  }
  return { from: from ?? YEAR_START, to: to ?? YEAR_END, unknown: from === undefined || to === undefined };
}

/** Whether a trainer holds the seat throughout a whole month. */
export function holdsIn(
  timeline: Timeline,
  scope: TitleScopeKey,
  trainerId: number,
  { year, month }: { year: number; month: number },
): boolean {
  return timeline
    .rows(scope)
    .filter((row) => row.trainer_id === trainerId)
    .some((row) => {
      const span = seatSpan(timeline, scope, row, year);
      return span !== null && Math.floor(span.from) < month && month < Math.floor(span.to);
    });
}
