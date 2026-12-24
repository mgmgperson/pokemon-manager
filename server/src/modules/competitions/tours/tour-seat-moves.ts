import type { TitleScopeKey } from '../title-history/title-history.types';
import { isTitleDate, type ReignDraft } from '../title-history/title-history.validation';
import { reignYears } from '../title-history/title-history.years';

// Seats that change hands without their own tour: a beaten Champion drops into the Elite Four
// seat the new Champion leaves, and a beaten Grand Champion into the new one's regional title.

/** The title whose loss puts its holder into this seat. */
export function titleAbove(scope: TitleScopeKey): TitleScopeKey | null {
  if (scope.kind === 'elite_four') return { kind: 'champion', region_id: scope.region_id };
  if (scope.kind === 'champion') return { kind: 'grand_champion', region_id: null };
  return null;
}

/** Whether one reign ends as the other starts: the same day, or the same year without both dates. */
function handsOver(ending: ReignDraft, starting: ReignDraft, year: number): boolean {
  if (reignYears(ending).ends_year !== year || reignYears(starting).starts_year !== year) return false;
  const dated = ending.ends_on !== null && isTitleDate(ending.ends_on) && isTitleDate(starting.starts_on);
  return !dated || ending.ends_on === starting.starts_on;
}

const sameTrainer = (row: ReignDraft) => (other: ReignDraft) => other.trainer_id === row.trainer_id;

/** Whether the trainer left this seat by winning the title above, rather than losing it. */
export function movedUp(row: ReignDraft, above: readonly ReignDraft[], year: number): boolean {
  return above.filter(sameTrainer(row)).some((title) => handsOver(row, title, year));
}

/** Whether the trainer took this seat by losing the title above, rather than winning a tour. */
export function droppedInto(
  row: ReignDraft,
  seat: readonly ReignDraft[],
  above: readonly ReignDraft[],
  year: number,
): boolean {
  // When both reigns fit inside the year, the seat came first unless an earlier reign led to the title.
  const climbedFromEarlier = seat
    .filter(sameTrainer(row))
    .some((other) => reignYears(other).ends_year === year && (reignYears(other).starts_year ?? year) < year);
  return above.filter(sameTrainer(row)).some((title) => {
    if (!handsOver(title, row, year)) return false;
    const eitherOrder = handsOver(row, title, year);
    return !eitherOrder || climbedFromEarlier;
  });
}

/** A seat the trainer drops into this year and keeps, so not the one they are promoted from. */
export function dropsInAndStays(
  row: ReignDraft,
  seat: readonly ReignDraft[],
  above: readonly ReignDraft[],
  year: number,
): boolean {
  return reignYears(row).ends_year !== year && droppedInto(row, seat, above, year);
}
