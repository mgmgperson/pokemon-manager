import { findTrainer, savedReigns, savedScope } from '../title-history/title-history.lookup';
import { buildTitleReview, reignAsDraft } from '../title-history/title-history.service';
import type {
  TitleReignRow,
  TitleReviewBody,
  TitleScopeKey,
} from '../title-history/title-history.types';
import {
  isTitleDate,
  scopeKey,
  type ReignDraft,
  type ScopeDraft,
  type TitleDraft,
} from '../title-history/title-history.validation';
import type { TourReviewContext } from './tour.review';
import type { TourReignLink } from './tour.validation';

type LinkedReign = ReignDraft | TitleReignRow;

const sameScope = (a: TitleScopeKey, b: TitleScopeKey): boolean => scopeKey(a) === scopeKey(b);

const yearOf = (date: string | null): number | undefined =>
  date && isTitleDate(date) ? Number(date.slice(0, 4)) : undefined;

function attachedScope(review: TourReviewContext, scope: TitleScopeKey): ScopeDraft | undefined {
  return review.draft.reigns?.scopes.find((entry) => sameScope(entry, scope));
}

/** The reign a link points at: the attached draft row, else the saved reign `reign-<id>`. */
function linkedReign(review: TourReviewContext, link: TourReignLink): LinkedReign | undefined {
  const attached = attachedScope(review, link.scope);
  if (attached) return attached.reigns.find((reign) => reign.key === link.key);
  return savedReigns(review.state.title, link.scope).find(
    (reign) => link.key === `reign-${reign.id}`,
  );
}

/**
 * Whether a reign scope may travel with this tour: the contested title, the E4 seat
 * a new Champion leaves to the beaten one, or the Champion title swapped in a Grand win.
 */
function isRelatedScope(review: TourReviewContext, scope: TitleScopeKey): boolean {
  const { tour } = review;
  const contested = tour.contested_scope;
  if (!contested) return false;
  if (sameScope(scope, contested)) return true;
  if (contested.kind === 'champion')
    return scope.kind === 'elite_four' && scope.region_id === contested.region_id;
  return (
    contested.kind === 'grand_champion' &&
    scope.kind === 'champion' &&
    tour.winner_id === tour.trainer_b_id
  );
}

/** Unfinished history is checked with saved reigns retained, but missing dates stay allowed. */
function unfinishedValidationDraft(review: TourReviewContext, reigns: TitleDraft): TitleDraft {
  const { title } = review.state;
  const scopes = reigns.scopes.map((scope) => {
    if (scope.adopt || savedScope(title, scope)?.history_adopted) {
      review.issue(
        'reigns',
        'Unfinished tour history cannot adopt or replace an authoritative exact-date timeline.',
      );
    }
    const retained = savedReigns(title, scope)
      .filter((row) => !scope.reigns.some((entry) => entry.id === row.id))
      .map((row) => reignAsDraft(title, row));
    return { ...scope, reigns: [...scope.reigns, ...retained] };
  });
  return { ...reigns, scopes };
}

function reviewUnfinishedRow(review: TourReviewContext, scope: ScopeDraft, row: ReignDraft): void {
  const { draft, state, participants } = review;
  const linked = draft.reign_links.some(
    (link) => sameScope(link.scope, scope) && link.key === row.key,
  );
  if (row.trainer_id === null || !participants.includes(row.trainer_id) || !linked) {
    review.issue('reigns', 'Only linked participant reigns belong in unfinished tour history.');
  }
  const startYear = row.starts_year ?? yearOf(row.starts_on);
  const endYear = row.ends_year ?? yearOf(row.ends_on);
  const saveYear = Number(state.title.gameDate.slice(0, 4));
  const startTooLate =
    startYear !== undefined &&
    (startYear > saveYear || (endYear !== undefined && startYear > endYear));
  if (startTooLate || (endYear !== undefined && endYear > saveYear)) {
    review.issue('reigns', 'Known reign years contradict the tour or save date.');
  }
  const birthYear = yearOf(findTrainer(state.title, row.trainer_id)?.birthdate ?? null);
  if (startYear !== undefined && birthYear !== undefined && startYear < birthYear) {
    review.issue('reigns', 'Known reign year is before the trainer was born.');
  }
}

function reviewUnfinishedReigns(review: TourReviewContext, reigns: TitleDraft): void {
  const { state, tour } = review;
  if (!state.reignDraftsReady) {
    review.issue(
      'reigns',
      'Upgrade this save to store tour-linked unfinished history. No dates need to be invented.',
    );
  }
  if (state.previousLinks.length) {
    review.issue(
      'reigns',
      'This tour already has finalized reign links. Edit its exact history without replacing it with unfinished records.',
    );
  }
  if (tour.winner_id !== tour.trainer_b_id) {
    review.issue(
      'reigns',
      'A successful defense needs no title transfer. Use the exact history editor for separate corrections.',
    );
  }
  const validation = buildTitleReview(
    state.title,
    unfinishedValidationDraft(review, reigns),
    tour.id,
  );
  for (const entry of validation.issues) {
    const row = reigns.scopes
      .find((scope) => scopeKey(scope) === entry.scope)
      ?.reigns.find((reign) => reign.key === entry.key);
    // Only absent dates stay unresolved; malformed or contradictory dates still reject.
    const missingDate =
      (entry.field === 'starts_on' && row?.starts_on === '') ||
      (entry.field === 'ends_on' && row?.ends_on === '');
    if (!missingDate) review.issue('reigns', `${entry.scope}: ${entry.message}`);
  }
  for (const scope of reigns.scopes)
    for (const row of scope.reigns) reviewUnfinishedRow(review, scope, row);
  review.warnings.push(
    'These tour-linked boundaries will be saved as unfinished history. Unknown dates stay unknown; canonical reigns and current league holders are unchanged.',
  );
}

/** Checks attached reign edits; returns the exact-history review when they will be applied. */
export function reviewTourReigns(review: TourReviewContext): TitleReviewBody | null {
  const { draft, state, tour } = review;
  const reigns = draft.reigns;
  if (!reigns) {
    if (draft.reign_mode === 'unfinished')
      review.issue('reigns', 'Prepare the title transfer before saving unfinished history.');
    return null;
  }
  let titleReview: TitleReviewBody | null = null;
  if (draft.reign_mode === 'unfinished') reviewUnfinishedReigns(review, reigns);
  else {
    titleReview = buildTitleReview(state.title, reigns, tour.id);
    for (const entry of titleReview.issues)
      review.issue('reigns', `${entry.scope}: ${entry.message}`);
  }
  for (const scope of reigns.scopes) {
    if (!isRelatedScope(review, scope)) {
      review.issue(
        'reigns',
        'Only the contested title and explicitly related promotion/demotion scopes belong in this tour bundle.',
      );
    }
  }
  return titleReview;
}

/** Other tours whose unfinished history already records this boundary. */
function recordedElsewhere(
  review: TourReviewContext,
  link: TourReignLink,
  reign: LinkedReign,
): number[] {
  const sameReign = (row: ReignDraft): boolean =>
    row.trainer_id === reign.trainer_id &&
    (row.key === link.key ||
      (reign.id !== null && row.id === reign.id) ||
      (reign.source_ref !== null && row.source_ref === reign.source_ref));
  const recorded = (row: ReignDraft, links: readonly TourReignLink[]): boolean =>
    links.some(
      (known) =>
        sameScope(known.scope, link.scope) && known.key === row.key && known.role === link.role,
    );
  return review.state.pendingReigns
    .filter((pending) => pending.tour_id !== review.tour.id)
    .filter((pending) =>
      pending.reigns.scopes
        .find((scope) => sameScope(scope, link.scope))
        ?.reigns.some((row) => sameReign(row) && recorded(row, pending.reign_links)),
    )
    .map((pending) => pending.tour_id);
}

function boundaryMatchesTour(
  review: TourReviewContext,
  link: TourReignLink,
  reign: LinkedReign,
  contested: TitleScopeKey,
): boolean {
  const { tour, participants } = review;
  const onContested = sameScope(link.scope, contested);
  const grandSwap =
    contested.kind === 'grand_champion' &&
    tour.winner_id === tour.trainer_b_id &&
    link.scope.kind === 'champion';
  const championsElite =
    contested.kind === 'champion' &&
    link.scope.kind === 'elite_four' &&
    link.scope.region_id === contested.region_id;
  if (link.role === 'acquisition') {
    const winnerAcquires = onContested && reign.trainer_id === tour.winner_id;
    const demotion =
      (grandSwap || (championsElite && tour.winner_id === tour.trainer_b_id)) &&
      reign.trainer_id === tour.trainer_a_id;
    return (winnerAcquires || demotion) && reign.starts_on === tour.ends_on;
  }
  const lostTitle = onContested && reign.trainer_id !== tour.winner_id;
  const promotion = championsElite && reign.trainer_id === tour.winner_id;
  const grandPromotion = grandSwap && reign.trainer_id === tour.winner_id;
  const participant = reign.trainer_id !== null && participants.includes(reign.trainer_id);
  return (
    (lostTitle || promotion || grandPromotion) && participant && reign.ends_on === tour.ends_on
  );
}

function linkIssues(
  review: TourReviewContext,
  link: TourReignLink,
  reign: LinkedReign | undefined,
): string[] {
  const { draft, tour, state } = review;
  const issues: string[] = [];
  const unfinished = draft.reign_mode === 'unfinished';
  const attached = draft.reigns?.scopes.some(
    (scope) => sameScope(scope, link.scope) && scope.reigns.some((row) => row.key === link.key),
  );
  if (unfinished && !attached)
    issues.push('Unfinished boundary links must refer to the attached participant reigns.');
  for (const otherTour of unfinished && reign ? recordedElsewhere(review, link, reign) : []) {
    issues.push(
      `This reign boundary is already recorded by tour #${otherTour}. Edit that tour instead of recording a second cause.`,
    );
  }
  const contested = tour.contested_scope;
  if (!reign || tour.purpose !== 'title' || !contested) {
    return [...issues, 'Resolve each reign link to a reviewed title-tour timeline row.'];
  }
  const saved = reign.id ? state.title.reigns.find((entry) => entry.id === reign.id) : undefined;
  const linkedTour = saved?.[`${link.role}_tour_id`];
  if (linkedTour !== null && linkedTour !== undefined && linkedTour !== tour.id) {
    issues.push('This reign already links to another tour; it cannot be silently reassigned.');
  }
  if (!boundaryMatchesTour(review, link, reign, contested)) {
    issues.push(
      link.role === 'acquisition'
        ? 'Acquisition must match the winning title, or the seat a beaten Champion or Grand Champion drops into, on the final tour date.'
        : 'Ending must match the losing title holder or explicit promotion, on the final tour date.',
    );
  }
  return issues;
}

function hasLink(
  review: TourReviewContext,
  scope: TitleScopeKey,
  role: TourReignLink['role'],
  trainerId: number,
): boolean {
  return review.draft.reign_links.some(
    (link) =>
      sameScope(link.scope, scope) &&
      link.role === role &&
      linkedReign(review, link)?.trainer_id === trainerId,
  );
}

function reviewTransferCompleteness(review: TourReviewContext): void {
  const { tour, draft } = review;
  const contested = tour.contested_scope;
  if (draft.reign_mode === 'unfinished' && contested) {
    for (const [role, trainerId] of [
      ['ending', tour.trainer_a_id],
      ['acquisition', tour.trainer_b_id],
    ] as const) {
      if (!hasLink(review, contested, role, trainerId)) {
        review.issue(
          'reign_links',
          'A title transfer must include both the former holder ending and the new holder beginning.',
        );
      }
    }
  }
  if (contested?.kind !== 'grand_champion') return;
  const grand: TitleScopeKey = { kind: 'grand_champion', region_id: null };
  for (const scope of draft.reigns?.scopes.filter((entry) => entry.kind === 'champion') ?? []) {
    // Without the swap the new Grand Champion's regional seat is only vacated.
    const swapped = draft.reign_links.some(
      (link) => sameScope(link.scope, scope) && link.role === 'acquisition',
    );
    const complete =
      hasLink(review, grand, 'ending', tour.trainer_a_id) &&
      hasLink(review, grand, 'acquisition', tour.trainer_b_id) &&
      hasLink(review, scope, 'ending', tour.trainer_b_id) &&
      (!swapped || hasLink(review, scope, 'acquisition', tour.trainer_a_id));
    if (!complete) {
      review.issue(
        'reign_links',
        'A Grand title change must end both former reigns and start the new Grand reign on the final tour date; a swapped regional Champion seat goes to the former Grand Champion.',
      );
    }
  }
}

export function reviewReignLinks(review: TourReviewContext): void {
  const seen = new Set<string>();
  for (const link of review.draft.reign_links) {
    const key = `${scopeKey(link.scope)}:${link.key}:${link.role}`;
    if (seen.has(key)) review.issue('reign_links', 'Duplicate reign link.');
    seen.add(key);
    for (const message of linkIssues(review, link, linkedReign(review, link)))
      review.issue('reign_links', message);
  }
  reviewTransferCompleteness(review);
}
