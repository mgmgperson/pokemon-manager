import { findTrainer, regionName } from '../title-history/title-history.lookup';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { scopeKey, type ReignDraft } from '../title-history/title-history.validation';
import { movedUp, titleAbove } from './tour-seat-moves';
import { endYear, holdsIn, monthOf, seatSpan, startYear, type SeatChange, type SeatRows } from './tour-seat-timeline';
import type { TourParticipation } from './tour-matchups';
import { sourceRows } from './tour-title-change';
import type { TourState } from './tour.repository';

// Checks lined-up tours against the reign history month by month, so nobody defends a seat they
// have already lost or not won yet, and nobody challenges the Elite Four without qualifying.

export interface LinedUpTour {
  year: number;
  month: number;
  scope: TitleScopeKey;
  holderId: number;
  challengerId: number;
  winnerId: number;
}

/** A seat's reigns, read once per scope. */
export function seatRowsOf(state: TourState): SeatRows {
  const cache = new Map<string, readonly ReignDraft[]>();
  return (scope) => {
    const key = scopeKey(scope);
    const rows = cache.get(key) ?? sourceRows(state, scope);
    cache.set(key, rows);
    return rows;
  };
}

/** Title changes already saved as tours. */
export function savedChanges(state: TourState): SeatChange[] {
  return state.tours.flatMap((tour) => {
    const scope = state.title.scopes.find((entry) => entry.id === tour.contested_scope_id);
    if (!scope || tour.winner_id !== tour.trainer_b_id || !tour.ends_on) return [];
    return [
      {
        year: Number(tour.ends_on.slice(0, 4)),
        month: monthOf(tour.ends_on),
        scope: { kind: scope.kind, region_id: scope.region_id },
        winnerId: tour.trainer_b_id,
        loserId: tour.trainer_a_id,
      },
    ];
  });
}

/** Only a past winner of the region's conference may challenge its Elite Four (WORLD.md). */
export function wonConferenceBefore(
  participation: readonly TourParticipation[],
  trainerId: number,
  regionId: number | null,
  { year, month }: { year: number; month: number },
): boolean {
  const before = `${String(year)}-${String(month).padStart(2, '0')}`;
  return participation.some(
    (row) => row.trainer_id === trainerId && row.winner === 1 && row.region_id === regionId && row.on_date.slice(0, 7) < before,
  );
}

/** What the reign history and the challenge rules have against each tour, by its place in the list. */
export function continuityProblems(
  state: TourState,
  tours: readonly LinedUpTour[],
  participation: readonly TourParticipation[],
): { index: number; reason: string }[] {
  const rows = seatRowsOf(state);
  const changes: SeatChange[] = [
    ...savedChanges(state),
    ...tours
      .filter((tour) => tour.winnerId === tour.challengerId)
      .map((tour) => ({ year: tour.year, month: tour.month, scope: tour.scope, winnerId: tour.winnerId, loserId: tour.holderId })),
  ];
  const timeline = { rows, changes };
  const name = (id: number): string => findTrainer(state.title, id)?.name ?? `#${String(id)}`;

  /** The holder's reigns that month; a title change happens in the reign's last month. */
  const holding = (tour: LinedUpTour, lastMonth: boolean): boolean =>
    rows(tour.scope).some((row) => {
      if (row.trainer_id !== tour.holderId) return false;
      const span = seatSpan(timeline, tour.scope, row, tour.year);
      if (!span) return false;
      const until = Math.floor(span.to);
      return span.unknown || (Math.floor(span.from) < tour.month && (lastMonth ? tour.month <= until : tour.month < until));
    });
  const losses = (tour: LinedUpTour): number =>
    changes.filter(
      (change) => change.year === tour.year && change.loserId === tour.holderId && scopeKey(change.scope) === scopeKey(tour.scope),
    ).length;
  const endings = (tour: LinedUpTour): number => {
    const above = titleAbove(tour.scope);
    return rows(tour.scope).filter(
      (row) => row.trainer_id === tour.holderId && endYear(row) === tour.year && !movedUp(row, above ? rows(above) : [], tour.year),
    ).length;
  };

  /** Whether a seat won this year would already have been left, by losing it or moving up. */
  const leftBeforeWinning = (tour: LinedUpTour): boolean =>
    rows(tour.scope).some((row) => {
      if (row.trainer_id !== tour.winnerId || startYear(row) !== tour.year || endYear(row) !== tour.year) return false;
      const span = seatSpan(timeline, tour.scope, row, tour.year);
      return span !== null && !span.unknown && span.to <= span.from;
    });

  function problem(tour: LinedUpTour): string | null {
    const change = tour.winnerId === tour.challengerId;
    if (change && losses(tour) > endings(tour)) {
      return endings(tour) ? `${name(tour.holderId)} loses this seat twice this year` : `${name(tour.holderId)} does not lose this seat in ${String(tour.year)}`;
    }
    if (change && leftBeforeWinning(tour)) return `${name(tour.winnerId)} would win this seat after already leaving it`;
    if (!holding(tour, change)) return `${name(tour.holderId)} does not hold this seat that month`;
    if (holdsIn(timeline, tour.scope, tour.challengerId, tour)) return `${name(tour.challengerId)} already holds this seat that month`;
    // Title changes come from the author's reign history, so only defences are held to the rule.
    const unqualified =
      !change &&
      tour.scope.kind === 'elite_four' &&
      !wonConferenceBefore(participation, tour.challengerId, tour.scope.region_id, tour);
    return unqualified
      ? `${name(tour.challengerId)} has not won the ${regionName(state.title, tour.scope.region_id)} conference before that month`
      : null;
  }
  return tours.flatMap((tour, index) => {
    const reason = problem(tour);
    return reason === null ? [] : [{ index, reason }];
  });
}
