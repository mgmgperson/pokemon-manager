import axios from 'axios';

export type TitleKind = 'champion' | 'elite_four' | 'grand_champion';
export interface ScopeKey {
  kind: TitleKind;
  region_id: number | null;
}
export interface ReignDraft {
  key: string;
  id: number | null;
  trainer_id: number | null;
  trainer_name: string;
  starts_on: string;
  ends_on: string | null;
  source_ref: string | null;
  notes: string | null;
  starts_year?: number;
  ends_year?: number;
}
export interface ScopeDraft extends ScopeKey {
  region_name: string;
  adopt: boolean;
  reigns: ReignDraft[];
}
export interface TitleDraft {
  version: 1;
  saveKey: string;
  snapshot: string;
  scopes: ScopeDraft[];
}
export interface TitleOverview {
  saveKey: string;
  snapshot: string;
  gameDate: string;
  schemaReady: boolean;
  regions: { id: number; name: string }[];
  scopes: (ScopeKey & {
    region_name: string;
    adopted: boolean;
    reignCount: number;
    current: { id: number; name: string }[];
  })[];
  pagination: { page: number; pageSize: number; total: number };
}
export interface TitleReview {
  draft: TitleDraft;
  nonce: string;
  token: string | null;
  canApply: boolean;
  issues: { scope: string; key: string | null; field: string; message: string }[];
  projections: (ScopeKey & { before: number[]; after: number[]; changed: boolean })[];
  changes: {
    scope: string;
    added: number;
    edited: number;
    removed: number;
    adopting: boolean;
  }[];
  edits: { scope: string; key: string; before: unknown; after: ReignDraft | null }[];
  notices: string[];
}
export interface TitleImport {
  draft: TitleDraft;
  unparsed: { line: number; text: string }[];
  notices: string[];
}
export interface SavedTitleDraft {
  revision: number;
  updatedAt: string;
  history: TitleImport;
}
export interface TrainerChoice {
  id: number;
  name: string;
}

const API = 'http://localhost:5000';
export const titleLabels: Record<TitleKind, string> = {
  champion: 'Champion',
  elite_four: 'Elite Four',
  grand_champion: 'Grand Champion',
};
/** A trainer's known name, or a fallback label for an id without one. */
export function trainerLabel(
  names: Readonly<Record<number, string | undefined>>,
  id: number,
  fallback = `#${String(id)}`,
): string {
  return names[id] ?? fallback;
}
/** Display text where null and an empty string both mean "not known". */
export function knownOr(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  return value;
}
export const scopeKey = (scope: ScopeKey): string => `${scope.kind}:${scope.region_id ?? 'global'}`;
export const scopeLabel = (scope: ScopeDraft | TitleOverview['scopes'][number]): string =>
  `${scope.region_name} · ${titleLabels[scope.kind]}`;

export async function fetchTitleOverview(): Promise<TitleOverview> {
  return (
    await axios.get<{ data: TitleOverview }>(`${API}/title-history`, { params: { pageSize: 100 } })
  ).data.data;
}
export async function fetchTitleScope(
  scope: ScopeKey,
): Promise<{ saveKey: string; snapshot: string; scope: ScopeDraft }> {
  return (
    await axios.get<{ data: { saveKey: string; snapshot: string; scope: ScopeDraft } }>(
      `${API}/title-history/scope`,
      { params: { kind: scope.kind, regionId: scope.region_id ?? undefined } },
    )
  ).data.data;
}
/** Largest draft file the editors accept for import. */
export const MAX_IMPORT_BYTES = 1_500_000;
export async function importTitleFile(file: File): Promise<TitleImport> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('Import files must be under 1.5 MB.');
  return (
    await axios.post<{ data: TitleImport }>(`${API}/title-history/import`, {
      text: await file.text(),
      filename: file.name,
    })
  ).data.data;
}
export async function reviewTitles(draft: TitleDraft): Promise<TitleReview> {
  return (await axios.post<{ data: TitleReview }>(`${API}/title-history/review`, draft)).data.data;
}
export async function fetchSavedTitleDraft(): Promise<SavedTitleDraft | null> {
  return (await axios.get<{ data: SavedTitleDraft | null }>(`${API}/title-history/draft`)).data
    .data;
}
export async function saveUnfinishedTitleDraft(
  history: TitleImport,
  revision: number,
): Promise<SavedTitleDraft> {
  return (
    await axios.post<{ data: SavedTitleDraft }>(`${API}/title-history/draft`, { history, revision })
  ).data.data;
}
export async function applyTitles(review: TitleReview): Promise<{
  saved: number;
  adopted: number;
  snapshot: string;
  saveKey: string;
  reignIds: Record<string, number>;
}> {
  return (
    await axios.post<{
      data: {
        saved: number;
        adopted: number;
        snapshot: string;
        saveKey: string;
        reignIds: Record<string, number>;
      };
    }>(`${API}/title-history/apply`, {
      draft: review.draft,
      token: review.token,
      nonce: review.nonce,
      confirm: true,
    })
  ).data.data;
}
export async function fetchTitleTrainerOptions(
  search: string,
  selectedId: number | null,
): Promise<TrainerChoice[]> {
  const response = await axios.get<{
    data: { id: number; fname: string | null; lname: string | null }[];
  }>(`${API}/trainers/options`, {
    params: { search: search || undefined, ids: selectedId ?? undefined },
  });
  return response.data.data.map((trainer) => ({
    id: trainer.id,
    name: `${trainer.fname ?? ''} ${trainer.lname ?? ''}`.trim(),
  }));
}

export function titleError(error: unknown): string {
  if (
    axios.isAxiosError<{ error?: unknown } | undefined>(error) &&
    typeof error.response?.data?.error === 'string'
  )
    return error.response.data.error;
  return error instanceof Error ? error.message : 'Unable to complete the request';
}

/** Downloads a value as a formatted JSON file. */
export function downloadJson(filename: string, value: unknown): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportTitleDraft(draft: TitleDraft, unparsed: TitleImport['unparsed'] = []): void {
  downloadJson(
    'title-history-draft.json',
    unparsed.length ? { draft, unparsed, notices: [] } : draft,
  );
}

const sameSourceRow = (row: ReignDraft, entry: ReignDraft): boolean =>
  (row.id !== null && entry.id === row.id) ||
  (row.source_ref !== null && entry.source_ref === row.source_ref);

/**
 * Overlays draft rows onto a saved timeline, matching by saved id or source
 * reference. A matched row keeps the saved id; `keepSavedKey` also keeps the
 * saved row's key so existing `reign-<id>` links still resolve.
 */
export function mergeReignRows(
  saved: readonly ReignDraft[],
  rows: readonly ReignDraft[],
  keepSavedKey: boolean,
): ReignDraft[] {
  const merged = [...saved];
  for (const row of rows) {
    const index = merged.findIndex((entry) => sameSourceRow(row, entry));
    if (index < 0) {
      merged.push(row);
      continue;
    }
    const existing = merged[index];
    merged[index] = { ...row, id: existing.id, key: keepSavedKey ? existing.key : row.key };
  }
  return merged;
}

export function readLocalTitleDraft(value: unknown): TitleDraft | null {
  const object = (entry: unknown): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && !Array.isArray(entry);
  const nullableText = (entry: unknown): boolean => entry === null || typeof entry === 'string';
  const nullableId = (entry: unknown): boolean =>
    entry === null || (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0);
  if (
    !object(value) ||
    value.version !== 1 ||
    typeof value.saveKey !== 'string' ||
    typeof value.snapshot !== 'string' ||
    !Array.isArray(value.scopes)
  )
    return null;
  if (
    !value.scopes.every(
      (scope: unknown) =>
        object(scope) &&
        ['champion', 'elite_four', 'grand_champion'].includes(String(scope.kind)) &&
        nullableId(scope.region_id) &&
        typeof scope.region_name === 'string' &&
        typeof scope.adopt === 'boolean' &&
        Array.isArray(scope.reigns) &&
        scope.reigns.every(
          (reign: unknown) =>
            object(reign) &&
            typeof reign.key === 'string' &&
            nullableId(reign.id) &&
            nullableId(reign.trainer_id) &&
            typeof reign.trainer_name === 'string' &&
            typeof reign.starts_on === 'string' &&
            nullableText(reign.ends_on) &&
            nullableText(reign.source_ref) &&
            nullableText(reign.notes),
        ),
    )
  )
    return null;
  return value as unknown as TitleDraft;
}
