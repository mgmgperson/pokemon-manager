import { z } from 'zod';
import type {
  TitleIssue,
  TitleKind,
  TitleReignRow,
  TitleScopeKey,
  TitleState,
} from './title-history.types';

export class TitleHistoryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Parses input or rejects it with a 400 listing every invalid path. */
export function parseOrReject<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const messages = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new TitleHistoryError(400, messages.join('; '));
}

export const titleKindSchema = z.enum(['elite_four', 'champion', 'grand_champion']);
export const positiveIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const nullableTextSchema = z.string().max(10000).nullable();
export const titleScopeKeySchema = z.strictObject({
  kind: titleKindSchema,
  region_id: positiveIdSchema.nullable(),
});
const MAX_DRAFT_REIGNS = 5000;
const yearSchema = z.number().int().min(1).max(9999);
export const reignDraftSchema = z.strictObject({
  key: z.string().min(1).max(200),
  id: positiveIdSchema.nullable(),
  trainer_id: positiveIdSchema.nullable(),
  trainer_name: z.string().max(300),
  starts_on: z.string().max(10),
  ends_on: z.string().max(10).nullable(),
  source_ref: nullableTextSchema,
  notes: nullableTextSchema,
  starts_year: yearSchema.optional(),
  ends_year: yearSchema.optional(),
});
export const scopeDraftSchema = titleScopeKeySchema.extend({
  region_name: z.string().max(200),
  adopt: z.boolean(),
  reigns: z.array(reignDraftSchema).max(MAX_DRAFT_REIGNS),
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

export type ReignDraft = z.infer<typeof reignDraftSchema>;
export type ScopeDraft = z.infer<typeof scopeDraftSchema>;
export type TitleDraft = z.infer<typeof titleDraftSchema>;
export type TitleImport = z.infer<typeof titleImportSchema>;

export const isTitleDate = (value: string): boolean => z.iso.date().safeParse(value).success;
export const scopeKey = (scope: TitleScopeKey): string =>
  `${scope.kind}:${scope.region_id === null ? 'global' : String(scope.region_id)}`;
export const titleCapacity = (kind: TitleKind): number => (kind === 'elite_four' ? 4 : 1);

export function parseTitleDraft(value: unknown): TitleDraft {
  return parseOrReject(titleDraftSchema, value);
}

export interface ScopedReign extends TitleScopeKey {
  reign: TitleReignRow;
}

const OPEN_END = '9999-12-31';
const overlaps = (a: TitleReignRow, b: TitleReignRow): boolean =>
  a.starts_on < (b.ends_on ?? OPEN_END) && b.starts_on < (a.ends_on ?? OPEN_END);
const reignIssue = (scope: string, message: string): TitleIssue => ({
  scope,
  key: null,
  field: 'reigns',
  message,
});

function capacityIssues(key: string, group: readonly ScopedReign[]): TitleIssue[] {
  const events = group
    .flatMap(({ reign }) => [
      { date: reign.starts_on, change: 1 },
      ...(reign.ends_on ? [{ date: reign.ends_on, change: -1 }] : []),
    ])
    .sort((a, b) => a.date.localeCompare(b.date) || a.change - b.change);
  let holders = 0;
  for (const event of events) {
    holders += event.change;
    if (holders > titleCapacity(group[0].kind)) {
      return [reignIssue(key, `Title capacity exceeded on ${event.date}.`)];
    }
  }
  return [];
}

function overlapIssues(key: string, group: readonly ScopedReign[]): TitleIssue[] {
  return group
    .filter(({ reign }, index) =>
      group
        .slice(index + 1)
        .some(
          ({ reign: other }) => other.trainer_id === reign.trainer_id && overlaps(other, reign),
        ),
    )
    .map(({ reign }) => reignIssue(key, `Trainer #${reign.trainer_id} has overlapping reigns.`));
}

function championEliteIssues(timelines: readonly ScopedReign[]): TitleIssue[] {
  return timelines
    .filter(
      (champion) =>
        champion.kind === 'champion' &&
        timelines.some(
          (entry) =>
            entry.kind === 'elite_four' &&
            entry.region_id === champion.region_id &&
            entry.reign.trainer_id === champion.reign.trainer_id &&
            overlaps(entry.reign, champion.reign),
        ),
    )
    .map((champion) =>
      reignIssue(
        scopeKey(champion),
        `Trainer #${champion.reign.trainer_id} overlaps Champion and E4 in the same region.`,
      ),
    );
}

export function timelineIssues(timelines: readonly ScopedReign[]): TitleIssue[] {
  const groups = Map.groupBy(timelines, scopeKey);
  return [
    ...[...groups].flatMap(([key, group]) => [
      ...capacityIssues(key, group),
      ...overlapIssues(key, group),
    ]),
    ...championEliteIssues(timelines),
  ];
}

const hasExactBounds = (reign: ReignDraft): boolean =>
  isTitleDate(reign.starts_on) &&
  (reign.ends_on === null || (isTitleDate(reign.ends_on) && reign.ends_on > reign.starts_on));

/** Saved reigns outside the draft's scopes, plus the draft's reigns that have exact bounds. */
export function draftTimeline(state: TitleState, draft: TitleDraft): ScopedReign[] {
  const replaced = new Set(draft.scopes.map(scopeKey));
  const scopesById = new Map(state.scopes.map((scope) => [scope.id, scope]));
  const saved = state.reigns.flatMap((reign): ScopedReign[] => {
    const scope = scopesById.get(reign.scope_id);
    if (!scope || replaced.has(scopeKey(scope))) return [];
    return [{ kind: scope.kind, region_id: scope.region_id, reign }];
  });
  const drafted = draft.scopes.flatMap((scope) =>
    scope.reigns.flatMap((reign, index): ScopedReign[] => {
      if (reign.trainer_id === null || !hasExactBounds(reign)) return [];
      const old = state.reigns.find((entry) => entry.id === reign.id);
      const row: TitleReignRow = {
        ...reign,
        id: reign.id ?? -(index + 1),
        trainer_id: reign.trainer_id,
        scope_id: old?.scope_id ?? 0,
        acquisition_tour_id: old?.acquisition_tour_id ?? null,
        ending_tour_id: old?.ending_tour_id ?? null,
      };
      return [{ kind: scope.kind, region_id: scope.region_id, reign: row }];
    }),
  );
  return [...saved, ...drafted];
}

export type ScopeHolders = TitleScopeKey & { trainers: number[] };

export function projectionIssues(projections: readonly ScopeHolders[]): TitleIssue[] {
  const issue = (scope: TitleScopeKey, message: string): TitleIssue => ({
    scope: scopeKey(scope),
    key: null,
    field: 'adopt',
    message,
  });
  return projections.flatMap((scope) => {
    const issues: TitleIssue[] = [];
    if (scope.trainers.length > titleCapacity(scope.kind)) {
      issues.push(issue(scope, 'Current title capacity would be exceeded.'));
    }
    const elite =
      scope.kind === 'champion'
        ? projections.find(
            (entry) => entry.kind === 'elite_four' && entry.region_id === scope.region_id,
          )
        : undefined;
    if (elite?.trainers.some((id) => scope.trainers.includes(id))) {
      issues.push(
        issue(scope, 'Current Champion/E4 holders conflict. Reconcile both scopes in this batch.'),
      );
    }
    return issues;
  });
}

/** Distinct trainers holding a reign on the date, ascending. Intervals are [start, end). */
export function holdersOn(reigns: readonly TitleReignRow[], date: string): number[] {
  const holding = reigns.filter(
    (reign) => reign.starts_on <= date && (reign.ends_on === null || reign.ends_on > date),
  );
  return [...new Set(holding.map((reign) => reign.trainer_id))].sort((a, b) => a - b);
}
