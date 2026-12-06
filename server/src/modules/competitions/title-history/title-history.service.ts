import sqlite3 from 'sqlite3';
import { z } from 'zod';
import {
  closeDatabase,
  openDatabase,
  queryAll,
  runInTransaction,
  runStatement,
} from '../../../infrastructure/database/sqlite';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import {
  currentHistoryTrainers,
  readTitleState,
  scopeKey,
  writeScopeDraft,
  writeTitleProjection,
} from './title-history.repository';
import {
  draftTimeline,
  isTitleDate,
  parseTitleDraft,
  projectedHolders,
  projectionIssues,
  timelineIssues,
  TitleHistoryError,
} from './title-history.validation';
import type {
  ScopeDraft,
  TitleDraft,
  TitleIssue,
  TitleOverview,
  TitleProjection,
  TitleReview,
  TitleScopeKey,
  TitleState,
} from './title-history.types';
import { issueReviewReceipt, useReviewReceipt } from './review-receipt';

// Isolate transactions from unrelated requests sharing the selected-save handle.
export async function withTitleConnection<T>(
  selected: sqlite3.Database,
  write: boolean,
  work: (database: sqlite3.Database) => Promise<T>,
): Promise<T> {
  const file = (
    await queryAll<{ name: string; file: string }>(selected, 'PRAGMA database_list')
  ).find((entry) => entry.name === 'main')?.file;
  if (!file) throw new TitleHistoryError(409, 'Select a file-backed save first');
  const database = await openDatabase(file, write ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    await runStatement(database, 'PRAGMA foreign_keys=ON');
    return await runInTransaction(database, () => work(database));
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      ['SQLITE_BUSY', 'SQLITE_LOCKED'].includes(String(error.code))
    ) {
      throw new TitleHistoryError(
        409,
        'The save changed or is busy. Refresh and review again; your draft is retained.',
      );
    }
    throw error;
  } finally {
    await closeDatabase(database);
  }
}

export function availableTitleScopes(state: TitleState): TitleScopeKey[] {
  return [
    { kind: 'grand_champion', region_id: null },
    ...state.regions.flatMap((region): TitleScopeKey[] => [
      { kind: 'champion', region_id: region.id },
      { kind: 'elite_four', region_id: region.id },
    ]),
  ];
}

export async function getTitleOverview(
  selected: sqlite3.Database,
  page: number,
  pageSize: number,
): Promise<TitleOverview> {
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    const scopes = availableTitleScopes(state);
    return {
      saveKey: state.saveKey,
      snapshot: state.snapshot,
      gameDate: state.gameDate,
      schemaReady: state.schemaReady,
      regions: state.regions,
      scopes: scopes.slice((page - 1) * pageSize, page * pageSize).map((scope) => {
        const saved = state.scopes.find((entry) => scopeKey(entry) === scopeKey(scope));
        return {
          ...scope,
          region_name:
            state.regions.find((region) => region.id === scope.region_id)?.name ?? 'Global',
          adopted: saved?.history_adopted === 1,
          reignCount: state.reigns.filter((reign) => reign.scope_id === saved?.id).length,
          current: state.current
            .filter((entry) => scopeKey(entry) === scopeKey(scope))
            .map((entry) => ({
              id: entry.trainer_id,
              name:
                state.trainers.find((trainer) => trainer.id === entry.trainer_id)?.name ??
                `#${entry.trainer_id}`,
            })),
        };
      }),
      pagination: { page, pageSize, total: scopes.length },
    };
  });
}

export async function getTitleScope(
  selected: sqlite3.Database,
  key: TitleScopeKey,
): Promise<{ snapshot: string; saveKey: string; scope: ScopeDraft }> {
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    if (!availableTitleScopes(state).some((scope) => scopeKey(scope) === scopeKey(key)))
      throw new TitleHistoryError(400, 'Unknown title scope');
    const existing = state.scopes.find((scope) => scopeKey(scope) === scopeKey(key));
    return {
      saveKey: state.saveKey,
      snapshot: state.snapshot,
      scope: {
        ...key,
        region_name: state.regions.find((region) => region.id === key.region_id)?.name ?? 'Global',
        adopt: existing?.history_adopted === 1,
        reigns: state.reigns
          .filter((reign) => reign.scope_id === existing?.id)
          .map((reign) => ({
            key: `reign-${reign.id}`,
            id: reign.id,
            trainer_id: reign.trainer_id,
            trainer_name:
              state.trainers.find((trainer) => trainer.id === reign.trainer_id)?.name ?? '',
            starts_on: reign.starts_on,
            ends_on: reign.ends_on,
            source_ref: reign.source_ref,
            notes: reign.notes,
          })),
      },
    };
  });
}

export function buildTitleReview(
  state: TitleState,
  draft: TitleDraft,
  editingTourId: number | null = null,
): Omit<TitleReview, 'nonce' | 'token'> {
  if (state.saveKey !== draft.saveKey || state.snapshot !== draft.snapshot)
    throw new TitleHistoryError(
      409,
      'This draft belongs to a different or changed save. Refresh context, inspect the differences and review again.',
    );
  if (!isTitleDate(state.gameDate)) throw new TitleHistoryError(409, 'The save clock is invalid');
  const issues: TitleIssue[] = [];
  const changes: TitleReview['changes'] = [];
  const edits: TitleReview['edits'] = [];
  const seenScopes = new Set<string>();
  for (const scope of draft.scopes) {
    const key = scopeKey(scope);
    const issue = (message: string, field = 'reigns', rowKey: string | null = null): void => {
      issues.push({ scope: key, key: rowKey, field, message });
    };
    if (seenScopes.has(key)) issue('A scope can appear only once in a batch.');
    seenScopes.add(key);
    if (!availableTitleScopes(state).some((entry) => scopeKey(entry) === key))
      issue('Resolve the unsupported region/title scope first.', 'region_id');
    const regionName =
      scope.kind === 'grand_champion'
        ? 'Global'
        : state.regions.find((region) => region.id === scope.region_id)?.name;
    if (regionName && scope.region_name !== regionName)
      issue('Region name and id differ. Reselect the intended region.', 'region_id');
    const oldScope = state.scopes.find((entry) => scopeKey(entry) === key);
    if (oldScope?.history_adopted && !scope.adopt)
      issue('An adopted scope cannot revert to legacy authority.', 'adopt');
    const previous = state.reigns.filter((entry) => entry.scope_id === oldScope?.id);
    const ids = new Set<number>();
    const keys = new Set<string>();
    for (const reign of scope.reigns) {
      if (keys.has(reign.key)) issue('Duplicate draft row key.', 'key', reign.key);
      keys.add(reign.key);
      if (reign.id !== null) {
        if (ids.has(reign.id)) issue('Duplicate saved reign id.', 'id', reign.key);
        ids.add(reign.id);
        const old = previous.find((entry) => entry.id === reign.id);
        if (!old) issue('Saved reign does not belong to this scope.', 'id', reign.key);
        const foreignStart =
          old?.acquisition_tour_id !== null && old?.acquisition_tour_id !== editingTourId;
        const foreignEnd = old?.ending_tour_id !== null && old?.ending_tour_id !== editingTourId;
        const changed =
          old &&
          (old.trainer_id !== reign.trainer_id ||
            old.starts_on !== reign.starts_on ||
            old.ends_on !== reign.ends_on);
        const unrelatedChange =
          old &&
          ((old.trainer_id !== reign.trainer_id && (foreignStart || foreignEnd)) ||
            (old.starts_on !== reign.starts_on && foreignStart) ||
            (old.ends_on !== reign.ends_on && foreignEnd));
        if (
          old &&
          (editingTourId === null
            ? (old.acquisition_tour_id !== null || old.ending_tour_id !== null) && changed
            : unrelatedChange)
        ) {
          issue(
            'Tour-linked dates/participants must be edited with their tour, not independently.',
            'starts_on',
            reign.key,
          );
        }
      }
      const trainer = state.trainers.find((entry) => entry.id === reign.trainer_id);
      if (!trainer)
        issue(
          'Select an existing trainer; ambiguous or missing identities remain held.',
          'trainer_id',
          reign.key,
        );
      else if (reign.trainer_name !== trainer.name)
        issue(
          'Trainer name and id differ. Reselect the intended trainer.',
          'trainer_id',
          reign.key,
        );
      if (!isTitleDate(reign.starts_on))
        issue('Approve an exact start date (YYYY-MM-DD).', 'starts_on', reign.key);
      else if (reign.starts_on > state.gameDate)
        issue('Historical start date is after the save date.', 'starts_on', reign.key);
      else if (
        trainer?.birthdate &&
        isTitleDate(trainer.birthdate) &&
        reign.starts_on < trainer.birthdate
      )
        issue('Reign starts before this trainer was born.', 'starts_on', reign.key);
      if (
        isTitleDate(reign.starts_on) &&
        reign.starts_year !== undefined &&
        Number(reign.starts_on.slice(0, 4)) !== reign.starts_year
      )
        issue(
          'Exact start differs from the source year. Correct the date or explicitly edit the source year.',
          'starts_on',
          reign.key,
        );
      if (
        reign.ends_on !== null &&
        isTitleDate(reign.ends_on) &&
        reign.ends_year !== undefined &&
        Number(reign.ends_on.slice(0, 4)) !== reign.ends_year
      )
        issue(
          'Exact end differs from the source year. Correct the date or explicitly edit the source year.',
          'ends_on',
          reign.key,
        );
      if (
        reign.ends_on !== null &&
        (!isTitleDate(reign.ends_on) ||
          reign.ends_on <= reign.starts_on ||
          reign.ends_on > state.gameDate)
      ) {
        issue(
          'End date must be valid, after the start, and not after the save date. Use ongoing only for an unended reign.',
          'ends_on',
          reign.key,
        );
      }
    }
    for (const old of previous.filter((entry) => !ids.has(entry.id))) {
      if (
        (old.acquisition_tour_id !== null && old.acquisition_tour_id !== editingTourId) ||
        (old.ending_tour_id !== null && old.ending_tour_id !== editingTourId)
      )
        issue('Cannot remove a tour-linked reign independently.');
      edits.push({ scope: key, key: `reign-${old.id}`, before: old, after: null });
    }
    const changedRows = scope.reigns.filter((entry) => {
      const old = previous.find((reign) => reign.id === entry.id);
      return (
        !old ||
        (['trainer_id', 'starts_on', 'ends_on', 'source_ref', 'notes'] as const).some(
          (field) => old[field] !== entry[field],
        )
      );
    });
    changedRows.forEach((entry) =>
      edits.push({
        scope: key,
        key: entry.key,
        before: previous.find((old) => old.id === entry.id) ?? null,
        after: entry,
      }),
    );
    changes.push({
      scope: key,
      added: scope.reigns.filter((entry) => entry.id === null).length,
      edited: changedRows.filter((entry) => entry.id !== null).length,
      removed: previous.filter((entry) => !ids.has(entry.id)).length,
      adopting: scope.adopt && !oldScope?.history_adopted,
    });
  }
  const timelines = draftTimeline(state, draft);
  const affectedRegions = new Set(draft.scopes.map((scope) => scope.region_id));
  issues.push(...timelineIssues(timelines.filter((entry) => affectedRegions.has(entry.region_id))));
  const adoptedKeys = new Set(state.scopes.filter((scope) => scope.history_adopted).map(scopeKey));
  draft.scopes.filter((scope) => scope.adopt).forEach((scope) => adoptedKeys.add(scopeKey(scope)));
  const allHolders = availableTitleScopes(state).map((scope) => ({
    ...scope,
    trainers: adoptedKeys.has(scopeKey(scope))
      ? projectedHolders(timelines, [scope], state.gameDate)[0].trainers
      : state.current
          .filter((entry) => scopeKey(entry) === scopeKey(scope))
          .map((entry) => entry.trainer_id),
  }));
  issues.push(
    ...projectionIssues(allHolders.filter((scope) => affectedRegions.has(scope.region_id))),
  );
  const projections: TitleProjection[] = draft.scopes
    .filter((scope) => scope.adopt)
    .map((scope) => {
      const before = state.current
        .filter((entry) => scopeKey(entry) === scopeKey(scope))
        .map((entry) => entry.trainer_id)
        .sort((a, b) => a - b);
      const after = allHolders.find((entry) => scopeKey(entry) === scopeKey(scope))?.trainers ?? [];
      return {
        kind: scope.kind,
        region_id: scope.region_id,
        before,
        after,
        changed: JSON.stringify(before) !== JSON.stringify(after),
      };
    });
  return {
    draft,
    issues,
    changes,
    edits,
    projections,
    canApply: state.schemaReady && issues.length === 0,
    notices: [
      ...(!state.schemaReady
        ? [
            'Schema upgrade required before saving. Drafting/exporting is available; no upgrade happens here.',
          ]
        : []),
      'Canonical intervals are [start, end): the end date is excluded. Only an explicitly ongoing reign has a null end; a blank date stays unfinished.',
      'Only explicitly adopted scopes change current holders. No title transfer implies a tour or challenge.',
    ],
  };
}

export function reviewTitleDraft(selected: sqlite3.Database, value: unknown): Promise<TitleReview> {
  const draft = parseTitleDraft(value);
  if (!draft.scopes.length) throw new TitleHistoryError(400, 'Select at least one scope to review');
  return withTitleConnection(selected, false, async (database) => {
    const review = buildTitleReview(await readTitleState(database), draft);
    const receipt = issueReviewReceipt('reigns', draft);
    return { ...review, ...receipt, token: review.canApply ? receipt.token : null };
  });
}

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
  const input = z
    .strictObject({
      draft: z.unknown(),
      nonce: z.uuid(),
      token: z.string().regex(/^[a-f0-9]{64}$/),
      confirm: z.literal(true),
    })
    .safeParse(value);
  if (!input.success)
    throw new TitleHistoryError(
      400,
      'Apply requires the exact reviewed draft, token, nonce and explicit confirmation.',
    );
  const draft = parseTitleDraft(input.data.draft);
  return useReviewReceipt('reigns', draft, input.data, () =>
    withTitleConnection(selected, true, async (database) => {
      const state = await readTitleState(database);
      const review = buildTitleReview(state, draft);
      if (!review.canApply)
        throw new TitleHistoryError(
          409,
          review.issues[0]?.message ?? 'Upgrade the selected database before saving title history.',
        );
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
  review: Omit<TitleReview, 'nonce' | 'token'>,
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const scope of review.draft.scopes) {
    const saved = await writeScopeDraft(
      database,
      scope,
      state.scopes.find((entry) => scopeKey(entry) === scopeKey(scope)),
    );
    for (const [key, id] of saved) ids.set(`${scopeKey(scope)}:${key}`, id);
  }
  for (const projection of review.projections)
    await writeTitleProjection(database, projection, projection.after);
  return ids;
}

/** Called within the clock owner's transaction, never from a GET handler. */
export async function refreshAdoptedTitles(
  database: sqlite3.Database,
  date: string,
): Promise<void> {
  if (!isTitleDate(date)) throw new TitleHistoryError(400, 'Invalid projection date');
  if (!(await inspectTitleHistorySchema(database)).hasTitleHistory) return;
  const state = await readTitleState(database);
  const adopted = state.scopes.filter((scope) => scope.history_adopted);
  const holders = availableTitleScopes(state).map((scope) => {
    const saved = adopted.find((entry) => scopeKey(entry) === scopeKey(scope));
    return {
      ...scope,
      trainers: saved
        ? currentHistoryTrainers(
            state.reigns.filter((reign) => reign.scope_id === saved.id),
            date,
          )
        : state.current
            .filter((entry) => scopeKey(entry) === scopeKey(scope))
            .map((entry) => entry.trainer_id),
    };
  });
  const adoptedRegions = new Set(adopted.map((scope) => scope.region_id));
  const issues = projectionIssues(holders.filter((scope) => adoptedRegions.has(scope.region_id)));
  if (issues.length) throw new TitleHistoryError(409, issues[0].message);
  for (const scope of adopted)
    await writeTitleProjection(
      database,
      scope,
      holders.find((entry) => scopeKey(entry) === scopeKey(scope))!.trainers,
    );
}
