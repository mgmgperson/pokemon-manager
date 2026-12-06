import { z } from 'zod';
import type {
  TitleDraft,
  TitleIssue,
  TitleReignRow,
  TitleScopeKey,
  TitleState,
} from './title-history.types';
import { currentHistoryTrainers, scopeKey } from './title-history.repository';

export class TitleHistoryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const titleKindSchema = z.enum(['elite_four', 'champion', 'grand_champion']);
const nullableText = z.string().max(10000).nullable();
const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const MAX_DRAFT_REIGNS = 5000;
export const scopeDraftSchema = z.strictObject({
  kind: titleKindSchema,
  region_id: positiveId.nullable(),
  region_name: z.string().max(200),
  adopt: z.boolean(),
  reigns: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(200),
        id: positiveId.nullable(),
        trainer_id: positiveId.nullable(),
        trainer_name: z.string().max(300),
        starts_on: z.string().max(10),
        ends_on: z.string().max(10).nullable(),
        source_ref: nullableText,
        notes: nullableText,
        starts_year: z.number().int().min(1).max(9999).optional(),
        ends_year: z.number().int().min(1).max(9999).optional(),
      }),
    )
    .max(MAX_DRAFT_REIGNS),
});
export const titleDraftSchema = z
  .strictObject({
    version: z.literal(1),
    saveKey: z.string().length(64),
    snapshot: z.string().length(64),
    scopes: z.array(scopeDraftSchema).max(100),
  })
  .refine(
    (draft) =>
      draft.scopes.reduce((count, scope) => count + scope.reigns.length, 0) <= MAX_DRAFT_REIGNS,
    'A draft may contain at most 5000 reigns',
  );
export const titleImportSchema = z.strictObject({
  draft: titleDraftSchema,
  unparsed: z
    .array(z.strictObject({ line: z.number().int().positive(), text: z.string().max(10000) }))
    .max(10000),
  notices: z.array(z.string().max(10000)).max(100),
});
export const isTitleDate = (value: string): boolean => z.iso.date().safeParse(value).success;

export function parseTitleDraft(value: unknown): TitleDraft {
  const parsed = titleDraftSchema.safeParse(value);
  if (!parsed.success)
    throw new TitleHistoryError(
      400,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  return parsed.data;
}

export interface ScopedReign extends TitleScopeKey {
  reign: TitleReignRow;
}

export function timelineIssues(timelines: readonly ScopedReign[]): TitleIssue[] {
  const issues: TitleIssue[] = [];
  const groups = new Map<string, ScopedReign[]>();
  for (const timeline of timelines) {
    const key = scopeKey(timeline);
    groups.set(key, [...(groups.get(key) ?? []), timeline]);
  }
  const overlap = (a: TitleReignRow, b: TitleReignRow): boolean =>
    a.starts_on < (b.ends_on ?? '9999-12-31') && b.starts_on < (a.ends_on ?? '9999-12-31');
  for (const [key, group] of groups) {
    const events = group
      .flatMap(({ reign }) => [
        { date: reign.starts_on, change: 1 },
        ...(reign.ends_on ? [{ date: reign.ends_on, change: -1 }] : []),
      ])
      .sort((a, b) => a.date.localeCompare(b.date) || a.change - b.change);
    let count = 0;
    for (const event of events) {
      count += event.change;
      if (count > (group[0].kind === 'elite_four' ? 4 : 1)) {
        issues.push({
          scope: key,
          key: null,
          field: 'reigns',
          message: `Title capacity exceeded on ${event.date}.`,
        });
        break;
      }
    }
    for (let index = 0; index < group.length; index += 1) {
      if (
        group
          .slice(index + 1)
          .some(
            ({ reign }) =>
              reign.trainer_id === group[index].reign.trainer_id &&
              overlap(reign, group[index].reign),
          )
      ) {
        issues.push({
          scope: key,
          key: null,
          field: 'reigns',
          message: `Trainer #${group[index].reign.trainer_id} has overlapping reigns.`,
        });
      }
    }
  }
  for (const champion of timelines.filter((entry) => entry.kind === 'champion')) {
    if (
      timelines.some(
        (entry) =>
          entry.kind === 'elite_four' &&
          entry.region_id === champion.region_id &&
          entry.reign.trainer_id === champion.reign.trainer_id &&
          overlap(entry.reign, champion.reign),
      )
    ) {
      issues.push({
        scope: scopeKey(champion),
        key: null,
        field: 'reigns',
        message: `Trainer #${champion.reign.trainer_id} overlaps Champion and E4 in the same region.`,
      });
    }
  }
  return issues;
}

export function draftTimeline(state: TitleState, draft: TitleDraft): ScopedReign[] {
  const replaced = new Set(draft.scopes.map(scopeKey));
  const timelines: ScopedReign[] = state.reigns.flatMap((reign) => {
    const scope = state.scopes.find((entry) => entry.id === reign.scope_id)!;
    return replaced.has(scopeKey(scope))
      ? []
      : [{ kind: scope.kind, region_id: scope.region_id, reign }];
  });
  for (const scope of draft.scopes)
    scope.reigns.forEach((reign, index) => {
      if (
        reign.trainer_id === null ||
        !isTitleDate(reign.starts_on) ||
        (reign.ends_on !== null &&
          (!isTitleDate(reign.ends_on) || reign.ends_on <= reign.starts_on))
      )
        return;
      const old = state.reigns.find((entry) => entry.id === reign.id);
      timelines.push({
        kind: scope.kind,
        region_id: scope.region_id,
        reign: {
          ...reign,
          id: reign.id ?? -(index + 1),
          trainer_id: reign.trainer_id,
          scope_id: old?.scope_id ?? 0,
          acquisition_tour_id: old?.acquisition_tour_id ?? null,
          ending_tour_id: old?.ending_tour_id ?? null,
        },
      });
    });
  return timelines;
}

export function projectionIssues(
  projections: Array<TitleScopeKey & { trainers: number[] }>,
): TitleIssue[] {
  const issues: TitleIssue[] = [];
  for (const scope of projections) {
    if (scope.trainers.length > (scope.kind === 'elite_four' ? 4 : 1)) {
      issues.push({
        scope: scopeKey(scope),
        key: null,
        field: 'adopt',
        message: 'Current title capacity would be exceeded.',
      });
    }
    if (scope.kind === 'champion') {
      const elite = projections.find(
        (entry) => entry.kind === 'elite_four' && entry.region_id === scope.region_id,
      );
      if (elite?.trainers.some((id) => scope.trainers.includes(id)))
        issues.push({
          scope: scopeKey(scope),
          key: null,
          field: 'adopt',
          message: 'Current Champion/E4 holders conflict. Reconcile both scopes in this batch.',
        });
    }
  }
  return issues;
}

export function projectedHolders(
  timelines: readonly ScopedReign[],
  scopes: readonly TitleScopeKey[],
  date: string,
): Array<TitleScopeKey & { trainers: number[] }> {
  return scopes.map((scope) => ({
    ...scope,
    trainers: currentHistoryTrainers(
      timelines.filter((entry) => scopeKey(entry) === scopeKey(scope)).map((entry) => entry.reign),
      date,
    ),
  }));
}
