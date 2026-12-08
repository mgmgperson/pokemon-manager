import {
  readLocalTitleDraft,
  scopeKey,
  titleError,
  type ReignDraft,
  type ScopeDraft,
  type TitleDraft,
  type TitleOverview,
  type TitleReview,
} from '../titleHistoryData';

/** Rows reviewed for finalization inside one scope, instead of whole scopes. */
export interface ReviewedRows {
  scope: string;
  keys: string[];
}

export interface AppliedTitles {
  snapshot: string;
  saveKey: string;
  reignIds: Record<string, number>;
}

export const titleDraftStorageKey = (saveKey: string): string => `title-history:${saveKey}:v1`;

/** The browser's stored draft for this save, or an empty draft and why it was not used. */
export function readStoredTitleDraft(context: TitleOverview): { draft: TitleDraft; error: string } {
  const empty: TitleDraft = {
    version: 1,
    saveKey: context.saveKey,
    snapshot: context.snapshot,
    scopes: [],
  };
  try {
    const text = localStorage.getItem(titleDraftStorageKey(context.saveKey));
    const draft = text ? readLocalTitleDraft(JSON.parse(text)) : empty;
    if (draft?.saveKey !== context.saveKey) {
      throw new Error('Stored draft is invalid or belongs to a different save');
    }
    return { draft, error: '' };
  } catch (error) {
    return {
      draft: empty,
      error: `${titleError(error)}. Local cache was not overwritten; export your work before resetting it.`,
    };
  }
}

/**
 * The browser draft after a save: finalized rows take their new saved ids;
 * fully applied scopes leave the draft.
 */
export function draftAfterApply(
  draft: TitleDraft,
  result: AppliedTitles,
  reviewedRows: ReviewedRows | null,
  appliedScopes: readonly number[],
): TitleDraft {
  const base = { ...draft, snapshot: result.snapshot, saveKey: result.saveKey };
  if (!reviewedRows) {
    return { ...base, scopes: draft.scopes.filter((_, index) => !appliedScopes.includes(index)) };
  }
  const scopes = draft.scopes.map((scope) => {
    if (scopeKey(scope) !== reviewedRows.scope) return scope;
    const reigns = scope.reigns.map((reign) =>
      reviewedRows.keys.includes(reign.key)
        ? { ...reign, id: result.reignIds[`${scopeKey(scope)}:${reign.key}`] ?? reign.id }
        : reign,
    );
    return { ...scope, reigns };
  });
  return { ...base, scopes };
}

/** Included scope indexes after removing the scope at `removed`. */
export const withoutScopeIndex = (included: readonly number[], removed: number): number[] =>
  included
    .filter((index) => index !== removed)
    .map((index) => (index > removed ? index - 1 : index));

/** The scope with this reign replaced by key, or added when the scope has no such reign. */
export function withReign(scope: ScopeDraft, reign: ReignDraft): ScopeDraft {
  const exists = scope.reigns.some((entry) => entry.key === reign.key);
  const reigns = exists
    ? scope.reigns.map((entry) => (entry.key === reign.key ? reign : entry))
    : [...scope.reigns, reign];
  return { ...scope, reigns };
}

/** Review issues reported against one reign of a scope; none before a review has run. */
export function reignIssues(
  review: TitleReview | null,
  scope: ScopeDraft,
  key: string,
): TitleReview['issues'] {
  if (!review) return [];
  return review.issues.filter((issue) => issue.scope === scopeKey(scope) && issue.key === key);
}
