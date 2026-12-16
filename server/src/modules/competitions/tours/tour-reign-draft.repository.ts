import { RequestError } from '../../../infrastructure/http/request-error';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import {
  scopeKey,
  type ReignDraft,
  type ScopeDraft,
  type TitleDraft,
} from '../title-history/title-history.validation';
import { tourDraftSchema, type TourDraft, type TourReignLink } from './tour.validation';

export interface TourReignDraft {
  tour_id: number;
  reigns: TitleDraft;
  reign_links: TourReignLink[];
  updated_at: string;
}
const payloadSchema = tourDraftSchema.pick({ reigns: true, reign_links: true });

export async function readTourReignDrafts(database: sqlite3.Database): Promise<TourReignDraft[]> {
  if (
    !(await queryOne(
      database,
      "SELECT name FROM sqlite_schema WHERE type='table' AND name='tour_reign_draft'",
    ))
  )
    return [];
  const rows = await queryAll<{ tour_id: number; payload: string; updated_at: string }>(
    database,
    'SELECT d.* FROM tour_reign_draft d JOIN tour t ON t.id=d.tour_id ORDER BY t.ends_on,t.id',
  );
  return rows.map((row) => {
    const parsed = payloadSchema.parse(JSON.parse(row.payload) as unknown);
    if (!parsed.reigns)
      throw new RequestError(409, `Tour #${row.tour_id} has an invalid unfinished history record`);
    return { tour_id: row.tour_id, ...parsed, reigns: parsed.reigns, updated_at: row.updated_at };
  });
}

export async function persistTourReignDraft(
  database: sqlite3.Database,
  tourId: number,
  draft: TourDraft,
): Promise<void> {
  if (draft.reign_mode !== 'unfinished' || !draft.reigns) {
    await runStatement(database, 'DELETE FROM tour_reign_draft WHERE tour_id=?', [tourId]);
    return;
  }
  const payload = JSON.stringify({ reigns: draft.reigns, reign_links: draft.reign_links });
  if (Buffer.byteLength(payload) > 1_500_000)
    throw new RequestError(400, 'Tour history must be under 1.5 MB');
  await runStatement(
    database,
    `INSERT INTO tour_reign_draft(tour_id,payload,updated_at) VALUES (?,?,?)
    ON CONFLICT(tour_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`,
    [tourId, payload, new Date().toISOString()],
  );
}

type BoundaryRole = TourReignLink['role'];

function mergedScope(merged: TitleDraft, source: ScopeDraft): ScopeDraft {
  const existing = merged.scopes.find((scope) => scopeKey(scope) === scopeKey(source));
  if (existing) return existing;
  const added = { ...source, adopt: false, reigns: [] };
  merged.scopes.push(added);
  return added;
}

/** Applies a linked boundary to the matching history row, or adds the row when none matches. */
function mergeBoundary(scope: ScopeDraft, row: ReignDraft, roles: ReadonlySet<BoundaryRole>): void {
  const existing = scope.reigns.find(
    (entry) =>
      entry.trainer_id === row.trainer_id &&
      (entry.key === row.key ||
        (row.id !== null && entry.id === row.id) ||
        (row.source_ref !== null && entry.source_ref === row.source_ref)),
  );
  if (!existing) {
    scope.reigns.push(structuredClone(row));
    return;
  }
  if (roles.has('ending'))
    Object.assign(existing, { ends_on: row.ends_on, ends_year: row.ends_year });
  if (roles.has('acquisition'))
    Object.assign(existing, { starts_on: row.starts_on, starts_year: row.starts_year });
}

function mergeScope(merged: TitleDraft, source: ScopeDraft, links: readonly TourReignLink[]): void {
  const scope = mergedScope(merged, source);
  for (const row of source.reigns) {
    const roles = new Set(
      links
        .filter((link) => scopeKey(link.scope) === scopeKey(source) && link.key === row.key)
        .map((link) => link.role),
    );
    if (roles.size) mergeBoundary(scope, row, roles);
  }
}

/** Overlay only tour-linked boundaries; unrelated source dates remain author-owned. */
export function mergeTourReignDrafts(
  history: TitleDraft,
  pending: readonly TourReignDraft[],
): TitleDraft {
  const merged = structuredClone(history);
  for (const proposal of pending) {
    for (const source of proposal.reigns.scopes) mergeScope(merged, source, proposal.reign_links);
  }
  return merged;
}
