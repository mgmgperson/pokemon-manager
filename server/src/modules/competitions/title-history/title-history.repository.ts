import { createHash } from 'crypto';
import { stat } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import type {
  CurrentTitleRow,
  ScopeDraft,
  TitleKind,
  TitleReignRow,
  TitleScopeKey,
  TitleScopeRow,
  TitleState,
} from './title-history.types';

export const titleTables: Record<TitleKind, string> = {
  champion: 'champion',
  elite_four: 'elite_four',
  grand_champion: 'grand_champion',
};
export const scopeKey = (scope: TitleScopeKey): string =>
  `${scope.kind}:${scope.region_id ?? 'global'}`;
export const titleDigest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function readTitleState(database: sqlite3.Database): Promise<TitleState> {
  const schema = await inspectTitleHistorySchema(database);
  const file = (
    await queryAll<{ name: string; file: string }>(database, 'PRAGMA database_list')
  ).find((entry) => entry.name === 'main')?.file;
  if (!file) throw new Error('Title-history authoring requires a file-backed save');
  const identity = await stat(file);
  const clock = await queryOne<{
    game_date: string;
    created_at: string | null;
    save_name: string | null;
  }>(
    database,
    'SELECT "current_date" AS game_date, created_at, save_name FROM game_state ORDER BY last_played_at DESC,id DESC LIMIT 1',
  );
  if (!clock) throw new Error('The save has no game clock');
  const [regions, people, current, scopes, reigns] = await Promise.all([
    queryAll<{ id: number; name: string }>(database, 'SELECT id,name FROM region ORDER BY id'),
    queryAll<{ id: number; fname: string | null; lname: string | null; birthdate: string | null }>(
      database,
      'SELECT id,fname,lname,birthdate FROM trainer ORDER BY id',
    ),
    queryAll<CurrentTitleRow>(
      database,
      `SELECT id,trainer_id,region_id,'champion' AS kind FROM champion
      UNION ALL SELECT id,trainer_id,region_id,'elite_four' AS kind FROM elite_four
      UNION ALL SELECT id,trainer_id,NULL AS region_id,'grand_champion' AS kind FROM grand_champion ORDER BY kind,region_id,id`,
    ),
    schema.hasTitleHistory
      ? queryAll<TitleScopeRow>(database, 'SELECT * FROM title_scope ORDER BY id')
      : Promise.resolve([]),
    schema.hasTitleHistory
      ? queryAll<TitleReignRow>(
          database,
          'SELECT * FROM title_reign ORDER BY scope_id,starts_on,id',
        )
      : Promise.resolve([]),
  ]);
  const trainers = people.map((person) => ({
    id: person.id,
    name: `${person.fname ?? ''} ${person.lname ?? ''}`.trim(),
    birthdate: person.birthdate,
  }));
  const saveKey = titleDigest([
    file,
    identity.dev,
    identity.ino,
    clock.created_at,
    clock.save_name,
  ]);
  const state = {
    saveKey,
    gameDate: clock.game_date,
    schemaReady: schema.hasTitleHistory,
    regions,
    trainers,
    current,
    scopes,
    reigns,
  };
  const definitions = await queryAll(
    database,
    'SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name',
  );
  return { ...state, snapshot: titleDigest([schema, definitions, state]) };
}

export function currentHistoryTrainers(reigns: readonly TitleReignRow[], date: string): number[] {
  return [
    ...new Set(
      reigns
        .filter(
          (reign) => reign.starts_on <= date && (reign.ends_on === null || reign.ends_on > date),
        )
        .map((reign) => reign.trainer_id),
    ),
  ].sort((a, b) => a - b);
}

export async function writeScopeDraft(
  database: sqlite3.Database,
  draft: ScopeDraft,
  existing: TitleScopeRow | undefined,
): Promise<Map<string, number>> {
  const scopeId =
    existing?.id ??
    (
      await runStatement(database, 'INSERT INTO title_scope(kind,region_id) VALUES (?,?)', [
        draft.kind,
        draft.region_id,
      ])
    ).lastInsertId;
  const previous = await queryAll<TitleReignRow>(
    database,
    'SELECT * FROM title_reign WHERE scope_id=?',
    [scopeId],
  );
  const retained = new Set(draft.reigns.map((reign) => reign.id));
  for (const reign of previous.filter((reign) => !retained.has(reign.id))) {
    await runStatement(database, 'DELETE FROM title_reign WHERE id=? AND scope_id=?', [
      reign.id,
      scopeId,
    ]);
  }
  const reignIds = new Map<string, number>();
  for (const reign of draft.reigns) {
    const parameters = [
      reign.trainer_id,
      reign.starts_on,
      reign.ends_on,
      reign.source_ref,
      reign.notes,
    ];
    if (reign.id !== null) {
      await runStatement(
        database,
        'UPDATE title_reign SET trainer_id=?,starts_on=?,ends_on=?,source_ref=?,notes=? WHERE id=? AND scope_id=?',
        [...parameters, reign.id, scopeId],
      );
      reignIds.set(reign.key, reign.id);
    } else {
      reignIds.set(
        reign.key,
        (
          await runStatement(
            database,
            'INSERT INTO title_reign(trainer_id,starts_on,ends_on,source_ref,notes,scope_id) VALUES (?,?,?,?,?,?)',
            [...parameters, scopeId],
          )
        ).lastInsertId,
      );
    }
  }
  if (draft.adopt)
    await runStatement(database, 'UPDATE title_scope SET history_adopted=1 WHERE id=?', [scopeId]);
  return reignIds;
}

export async function writeTitleProjection(
  database: sqlite3.Database,
  scope: TitleScopeKey,
  trainerIds: readonly number[],
): Promise<void> {
  const table = titleTables[scope.kind];
  const where = scope.region_id === null ? '' : ' WHERE region_id=?';
  const regionParameters = scope.region_id === null ? [] : [scope.region_id];
  const previous = await queryAll<{ id: number; trainer_id: number }>(
    database,
    `SELECT id,trainer_id FROM ${table}${where}`,
    regionParameters,
  );
  const kept = new Set<number>();
  for (const row of previous) {
    if (trainerIds.includes(row.trainer_id) && !kept.has(row.trainer_id)) {
      kept.add(row.trainer_id);
      continue;
    }
    await runStatement(database, `DELETE FROM ${table} WHERE id=?`, [row.id]);
  }
  for (const trainerId of trainerIds.filter((id) => !kept.has(id))) {
    await runStatement(
      database,
      scope.region_id === null
        ? `INSERT INTO ${table}(trainer_id) VALUES (?)`
        : `INSERT INTO ${table}(trainer_id,region_id) VALUES (?,?)`,
      scope.region_id === null ? [trainerId] : [trainerId, scope.region_id],
    );
  }
}
