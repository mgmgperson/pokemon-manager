import { queryOne } from '../../../infrastructure/database/sqlite';
import { RequestError } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { readTitleState, writeScopeDraft, writeTitleProjection } from './title-history.repository';
import {
  availableTitleScopes,
  currentHolders,
  findTrainer,
  isAvailableScope,
  regionName,
  savedReigns,
  savedScope,
} from './title-history.lookup';
import {
  draftTimeline,
  holdersOn,
  isTitleDate,
  parseTitleDraft,
  projectionIssues,
  scopeKey,
  timelineIssues,
  type ReignDraft,
  type ScopeDraft,
  type ScopeHolders,
  type TitleDraft,
} from './title-history.validation';
import type {
  TitleIssue,
  TitleOverview,
  TitleProjection,
  TitleReignRow,
  TitleReview,
  TitleReviewBody,
  TitleScopeKey,
  TitleState,
} from './title-history.types';
import {
  appliedReviewFields,
  issueReviewReceipt,
  useReviewReceipt,
} from '../shared/review-receipt';

const REVIEW_NOTICES = [
  'Canonical intervals are [start, end): the end date is excluded. Only an explicitly ongoing reign has a null end; a blank date stays unfinished.',
  'Only explicitly adopted scopes change current holders. No title transfer implies a tour or challenge.',
];
const UPGRADE_NOTICE =
  'Schema upgrade required before saving. Drafting/exporting is available; no upgrade happens here.';
const EDITED_FIELDS = ['trainer_id', 'starts_on', 'ends_on', 'source_ref', 'notes'] as const;

export async function getTitleOverview(
  selected: sqlite3.Database,
  page: number,
  pageSize: number,
): Promise<TitleOverview> {
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    const scopes = availableTitleScopes(state);
    const summarize = (scope: TitleScopeKey): TitleOverview['scopes'][number] => ({
      ...scope,
      region_name: regionName(state, scope.region_id),
      adopted: savedScope(state, scope)?.history_adopted === 1,
      reignCount: savedReigns(state, scope).length,
      current: currentHolders(state, scope).map((id) => ({
        id,
        name: findTrainer(state, id)?.name ?? `#${id}`,
      })),
    });
    return {
      saveKey: state.saveKey,
      snapshot: state.snapshot,
      gameDate: state.gameDate,
      schemaReady: state.schemaReady,
      regions: state.regions,
      scopes: scopes.slice((page - 1) * pageSize, page * pageSize).map(summarize),
      pagination: { page, pageSize, total: scopes.length },
    };
  });
}

/** A saved reign as an editable draft row. */
export const reignAsDraft = (state: TitleState, reign: TitleReignRow): ReignDraft => ({
  key: `reign-${reign.id}`,
  id: reign.id,
  trainer_id: reign.trainer_id,
  trainer_name: findTrainer(state, reign.trainer_id)?.name ?? '',
  starts_on: reign.starts_on,
  ends_on: reign.ends_on,
  source_ref: reign.source_ref,
  notes: reign.notes,
});

export async function getTitleScope(
  selected: sqlite3.Database,
  key: TitleScopeKey,
): Promise<{ snapshot: string; saveKey: string; scope: ScopeDraft }> {
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    if (!isAvailableScope(state, key)) throw new RequestError(400, 'Unknown title scope');
    const scope: ScopeDraft = {
      ...key,
      region_name: regionName(state, key.region_id),
      adopt: savedScope(state, key)?.history_adopted === 1,
      reigns: savedReigns(state, key).map((reign) => reignAsDraft(state, reign)),
    };
    return { saveKey: state.saveKey, snapshot: state.snapshot, scope };
  });
}

/** Whether the edit touches a boundary that a tour (other than the one being edited) owns. */
function tourLinkConflict(
  old: TitleReignRow,
  reign: ReignDraft,
  editingTourId: number | null,
): boolean {
  const trainerChanged = old.trainer_id !== reign.trainer_id;
  const startChanged = old.starts_on !== reign.starts_on;
  const endChanged = old.ends_on !== reign.ends_on;
  if (editingTourId === null) {
    const linked = old.acquisition_tour_id !== null || old.ending_tour_id !== null;
    return linked && (trainerChanged || startChanged || endChanged);
  }
  const foreignStart =
    old.acquisition_tour_id !== null && old.acquisition_tour_id !== editingTourId;
  const foreignEnd = old.ending_tour_id !== null && old.ending_tour_id !== editingTourId;
  return (
    (trainerChanged && (foreignStart || foreignEnd)) ||
    (startChanged && foreignStart) ||
    (endChanged && foreignEnd)
  );
}

type Report = (message: string, field: string, rowKey: string | null) => void;

function reviewReignDates(state: TitleState, reign: ReignDraft, report: Report): void {
  const birthdate = findTrainer(state, reign.trainer_id)?.birthdate;
  const startYear = Number(reign.starts_on.slice(0, 4));
  if (!isTitleDate(reign.starts_on)) {
    report('Approve an exact start date (YYYY-MM-DD).', 'starts_on', reign.key);
  } else if (reign.starts_on > state.gameDate) {
    report('Historical start date is after the save date.', 'starts_on', reign.key);
  } else if (birthdate && isTitleDate(birthdate) && reign.starts_on < birthdate) {
    report('Reign starts before this trainer was born.', 'starts_on', reign.key);
  }
  if (
    isTitleDate(reign.starts_on) &&
    reign.starts_year !== undefined &&
    startYear !== reign.starts_year
  ) {
    report(
      'Exact start differs from the source year. Correct the date or explicitly edit the source year.',
      'starts_on',
      reign.key,
    );
  }
  const ends = reign.ends_on;
  if (ends === null) return;
  if (
    isTitleDate(ends) &&
    reign.ends_year !== undefined &&
    Number(ends.slice(0, 4)) !== reign.ends_year
  ) {
    report(
      'Exact end differs from the source year. Correct the date or explicitly edit the source year.',
      'ends_on',
      reign.key,
    );
  }
  if (!isTitleDate(ends) || ends <= reign.starts_on || ends > state.gameDate) {
    report(
      'End date must be valid, after the start, and not after the save date. Use ongoing only for an unended reign.',
      'ends_on',
      reign.key,
    );
  }
}

function reviewReignIdentity(state: TitleState, reign: ReignDraft, report: Report): void {
  const trainer = findTrainer(state, reign.trainer_id);
  if (!trainer) {
    report(
      'Select an existing trainer; ambiguous or missing identities remain held.',
      'trainer_id',
      reign.key,
    );
  } else if (reign.trainer_name !== trainer.name) {
    report('Trainer name and id differ. Reselect the intended trainer.', 'trainer_id', reign.key);
  }
}

interface ScopeReview {
  change: TitleReviewBody['changes'][number];
  edits: TitleReviewBody['edits'];
}

function reviewScopeIdentity(state: TitleState, scope: ScopeDraft, report: Report): void {
  if (!isAvailableScope(state, scope)) {
    report('Resolve the unsupported region/title scope first.', 'region_id', null);
  }
  const expectedName =
    scope.kind === 'grand_champion'
      ? 'Global'
      : state.regions.find((region) => region.id === scope.region_id)?.name;
  if (expectedName && scope.region_name !== expectedName) {
    report('Region name and id differ. Reselect the intended region.', 'region_id', null);
  }
  if (savedScope(state, scope)?.history_adopted && !scope.adopt) {
    report('An adopted scope cannot revert to legacy authority.', 'adopt', null);
  }
}

/** Reviews each draft row; returns the saved reign ids the draft keeps. */
function reviewScopeRows(
  state: TitleState,
  scope: ScopeDraft,
  editingTourId: number | null,
  report: Report,
): Set<number> {
  const previous = savedReigns(state, scope);
  const ids = new Set<number>();
  const keys = new Set<string>();
  for (const reign of scope.reigns) {
    if (keys.has(reign.key)) report('Duplicate draft row key.', 'key', reign.key);
    keys.add(reign.key);
    if (reign.id !== null) {
      if (ids.has(reign.id)) report('Duplicate saved reign id.', 'id', reign.key);
      ids.add(reign.id);
      const old = previous.find((entry) => entry.id === reign.id);
      if (!old) report('Saved reign does not belong to this scope.', 'id', reign.key);
      else if (tourLinkConflict(old, reign, editingTourId)) {
        report(
          'Tour-linked dates/participants must be edited with their tour, not independently.',
          'starts_on',
          reign.key,
        );
      }
    }
    reviewReignIdentity(state, reign, report);
    reviewReignDates(state, reign, report);
  }
  return ids;
}

function reviewScope(
  state: TitleState,
  scope: ScopeDraft,
  editingTourId: number | null,
  report: Report,
): ScopeReview {
  const key = scopeKey(scope);
  reviewScopeIdentity(state, scope, report);
  const oldScope = savedScope(state, scope);
  const previous = savedReigns(state, scope);
  const ids = reviewScopeRows(state, scope, editingTourId, report);
  const removed = previous.filter((old) => !ids.has(old.id));
  const foreign = (tourId: number | null): boolean => tourId !== null && tourId !== editingTourId;
  for (const old of removed) {
    if (foreign(old.acquisition_tour_id) || foreign(old.ending_tour_id)) {
      report('Cannot remove a tour-linked reign independently.', 'reigns', null);
    }
  }
  const changed = scope.reigns.filter((entry) => {
    const old = previous.find((reign) => reign.id === entry.id);
    return !old || EDITED_FIELDS.some((field) => old[field] !== entry[field]);
  });
  const edits = [
    ...removed.map((old) => ({ scope: key, key: `reign-${old.id}`, before: old, after: null })),
    ...changed.map((entry) => ({
      scope: key,
      key: entry.key,
      before: previous.find((old) => old.id === entry.id) ?? null,
      after: entry,
    })),
  ];
  const change = {
    scope: key,
    added: scope.reigns.filter((entry) => entry.id === null).length,
    edited: changed.filter((entry) => entry.id !== null).length,
    removed: removed.length,
    adopting: scope.adopt && !oldScope?.history_adopted,
  };
  return { change, edits };
}

/** Current holders of every title once the draft's adopted scopes follow their timelines. */
function projectHolders(
  state: TitleState,
  draft: TitleDraft,
  timelines: ReturnType<typeof draftTimeline>,
): ScopeHolders[] {
  const adopted = new Set([
    ...state.scopes.filter((scope) => scope.history_adopted).map(scopeKey),
    ...draft.scopes.filter((scope) => scope.adopt).map(scopeKey),
  ]);
  return availableTitleScopes(state).map((scope) => {
    const key = scopeKey(scope);
    const reigns = timelines.filter((entry) => scopeKey(entry) === key).map((entry) => entry.reign);
    const trainers = adopted.has(key)
      ? holdersOn(reigns, state.gameDate)
      : currentHolders(state, scope);
    return { ...scope, trainers };
  });
}

export function buildTitleReview(
  state: TitleState,
  draft: TitleDraft,
  editingTourId: number | null = null,
): TitleReviewBody {
  if (state.saveKey !== draft.saveKey || state.snapshot !== draft.snapshot) {
    throw new RequestError(
      409,
      'This draft belongs to a different or changed save. Refresh context, inspect the differences and review again.',
    );
  }
  if (!isTitleDate(state.gameDate)) throw new RequestError(409, 'The save clock is invalid');
  const issues: TitleIssue[] = [];
  const reviews = draft.scopes.map((scope, index) => {
    const key = scopeKey(scope);
    const report: Report = (message, field, rowKey) =>
      issues.push({ scope: key, key: rowKey, field, message });
    if (draft.scopes.slice(0, index).some((other) => scopeKey(other) === key)) {
      report('A scope can appear only once in a batch.', 'reigns', null);
    }
    return reviewScope(state, scope, editingTourId, report);
  });
  const timelines = draftTimeline(state, draft);
  const affected = new Set(draft.scopes.map((scope) => scope.region_id));
  issues.push(...timelineIssues(timelines.filter((entry) => affected.has(entry.region_id))));
  const holders = projectHolders(state, draft, timelines);
  issues.push(...projectionIssues(holders.filter((scope) => affected.has(scope.region_id))));
  const projections: TitleProjection[] = draft.scopes
    .filter((scope) => scope.adopt)
    .map((scope) => {
      const before = currentHolders(state, scope).sort((a, b) => a - b);
      const after = holders.find((entry) => scopeKey(entry) === scopeKey(scope))?.trainers ?? [];
      const changed = JSON.stringify(before) !== JSON.stringify(after);
      return { kind: scope.kind, region_id: scope.region_id, before, after, changed };
    });
  return {
    draft,
    issues,
    changes: reviews.map((review) => review.change),
    edits: reviews.flatMap((review) => review.edits),
    projections,
    canApply: state.schemaReady && issues.length === 0,
    notices: [...(state.schemaReady ? [] : [UPGRADE_NOTICE]), ...REVIEW_NOTICES],
  };
}

export function reviewTitleDraft(selected: sqlite3.Database, value: unknown): Promise<TitleReview> {
  const draft = parseTitleDraft(value);
  if (!draft.scopes.length) throw new RequestError(400, 'Select at least one scope to review');
  return withSaveConnection(selected, false, async (database) => {
    const review = buildTitleReview(await readTitleState(database), draft);
    const receipt = issueReviewReceipt('reigns', draft);
    return { ...review, ...receipt, token: review.canApply ? receipt.token : null };
  });
}

const applyInput = z.strictObject(appliedReviewFields);

export async function applyTitleDraft(
  selected: sqlite3.Database,
  value: unknown,
): Promise<{
  saved: number;
  adopted: number;
  snapshot: string;
  saveKey: string;
  reignIds: Record<string, number>;
}> {
  const input = applyInput.safeParse(value);
  if (!input.success) {
    throw new RequestError(
      400,
      'Apply requires the exact reviewed draft, token, nonce and explicit confirmation.',
    );
  }
  const draft = parseTitleDraft(input.data.draft);
  return useReviewReceipt('reigns', draft, input.data, () =>
    withSaveConnection(selected, true, async (database) => {
      const state = await readTitleState(database);
      const review = buildTitleReview(state, draft);
      if (!review.canApply) {
        throw new RequestError(
          409,
          review.issues[0]?.message ?? 'Upgrade the selected database before saving title history.',
        );
      }
      const reignIds = await persistTitleDraft(database, state, review);
      const after = await readTitleState(database);
      return {
        saved: draft.scopes.reduce((sum, scope) => sum + scope.reigns.length, 0),
        adopted: review.projections.length,
        snapshot: after.snapshot,
        saveKey: after.saveKey,
        reignIds: Object.fromEntries(reignIds),
      };
    }),
  );
}

/** The caller owns the transaction and has revalidated this review against its state. */
export async function persistTitleDraft(
  database: sqlite3.Database,
  state: TitleState,
  review: TitleReviewBody,
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const scope of review.draft.scopes) {
    const saved = await writeScopeDraft(database, scope, savedScope(state, scope));
    for (const [key, id] of saved) ids.set(`${scopeKey(scope)}:${key}`, id);
  }
  for (const projection of review.projections) {
    await writeTitleProjection(database, projection, projection.after);
  }
  return ids;
}

/** Called within the clock owner's transaction, never from a GET handler. */
export async function refreshAdoptedTitles(
  database: sqlite3.Database,
  date: string,
): Promise<void> {
  if (!isTitleDate(date)) throw new RequestError(400, 'Invalid projection date');
  if (!(await inspectTitleHistorySchema(database)).hasTitleHistory) return;
  // Runs every simulated day, and reading the whole title state is slow.
  if (!(await queryOne(database, 'SELECT 1 FROM title_scope WHERE history_adopted=1 LIMIT 1'))) return;
  const state = await readTitleState(database);
  const adopted = state.scopes.filter((scope) => scope.history_adopted);
  const adoptedKeys = new Set(adopted.map(scopeKey));
  const holders = availableTitleScopes(state).map((scope) => ({
    ...scope,
    trainers: adoptedKeys.has(scopeKey(scope))
      ? holdersOn(savedReigns(state, scope), date)
      : currentHolders(state, scope),
  }));
  const adoptedRegions = new Set(adopted.map((scope) => scope.region_id));
  const issues = projectionIssues(holders.filter((scope) => adoptedRegions.has(scope.region_id)));
  if (issues.length) throw new RequestError(409, issues[0].message);
  for (const scope of adopted) {
    const projected = holders.find((entry) => scopeKey(entry) === scopeKey(scope));
    if (projected) await writeTitleProjection(database, scope, projected.trainers);
  }
}
