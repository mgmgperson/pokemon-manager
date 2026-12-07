import { createHash } from 'crypto';
import { stat } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import {
  closeDatabase,
  openDatabase,
  queryAll,
  queryOne,
  runInTransaction,
  runStatement,
} from '../../../infrastructure/database/sqlite';
import { TitleHistoryError } from './title-history.validation';
import type {
  CurrentTitleRow,
  Region,
  TitleReignRow,
  TitleScopeKey,
  TitleScopeRow,
  TitleState,
} from './title-history.types';
import type { ScopeDraft } from './title-history.validation';

export const titleDigest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The file behind the connection's main database; empty or undefined when not file-backed. */
export async function saveFilePath(database: sqlite3.Database): Promise<string | undefined> {
  const entries = await queryAll<{ name: string; file: string }>(database, 'PRAGMA database_list');
  return entries.find((entry) => entry.name === 'main')?.file;
}

const isBusy = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'SQLITE_BUSY' || error.code === 'SQLITE_LOCKED');

/**
 * Runs work in its own transaction on a separate connection to the selected save,
 * isolated from unrelated requests that share the selected-save handle.
 */
export async function withTitleConnection<T>(
  selected: sqlite3.Database,
  write: boolean,
  work: (database: sqlite3.Database) => Promise<T>,
): Promise<T> {
  const file = await saveFilePath(selected);
  if (!file) throw new TitleHistoryError(409, 'Select a file-backed save first');
  const database = await openDatabase(file, write ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    await runStatement(database, 'PRAGMA foreign_keys=ON');
    return await runInTransaction(database, () => work(database));
  } catch (error) {
    if (isBusy(error)) {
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

interface TrainerRow {
  id: number;
  fname: string | null;
  lname: string | null;
  birthdate: string | null;
}
interface ClockRow {
  game_date: string;
  created_at: string | null;
  save_name: string | null;
}

const CURRENT_TITLES_SQL = `SELECT id,trainer_id,region_id,'champion' AS kind FROM champion
  UNION ALL SELECT id,trainer_id,region_id,'elite_four' AS kind FROM elite_four
  UNION ALL SELECT id,trainer_id,NULL AS region_id,'grand_champion' AS kind FROM grand_champion
  ORDER BY kind,region_id,id`;

export async function readTitleState(database: sqlite3.Database): Promise<TitleState> {
  const schema = await inspectTitleHistorySchema(database);
  const file = await saveFilePath(database);
  if (!file) throw new Error('Title-history authoring requires a file-backed save');
  const identity = await stat(file);
  const clock = await queryOne<ClockRow>(
    database,
    'SELECT "current_date" AS game_date, created_at, save_name FROM game_state ORDER BY last_played_at DESC,id DESC LIMIT 1',
  );
  if (!clock) throw new Error('The save has no game clock');
  const historyRows = <Row>(sql: string): Promise<Row[]> =>
    schema.hasTitleHistory ? queryAll<Row>(database, sql) : Promise.resolve([]);
  const [regions, people, current, scopes, reigns] = await Promise.all([
    queryAll<Region>(database, 'SELECT id,name FROM region ORDER BY id'),
    queryAll<TrainerRow>(database, 'SELECT id,fname,lname,birthdate FROM trainer ORDER BY id'),
    queryAll<CurrentTitleRow>(database, CURRENT_TITLES_SQL),
    historyRows<TitleScopeRow>('SELECT * FROM title_scope ORDER BY id'),
    historyRows<TitleReignRow>('SELECT * FROM title_reign ORDER BY scope_id,starts_on,id'),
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

/** Replaces a scope's saved reigns with the draft's; returns ids by draft row key. */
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
  const retained = new Set(draft.reigns.map((reign) => reign.id));
  const previous = await queryAll<{ id: number }>(
    database,
    'SELECT id FROM title_reign WHERE scope_id=?',
    [scopeId],
  );
  for (const reign of previous.filter((row) => !retained.has(row.id))) {
    await runStatement(database, 'DELETE FROM title_reign WHERE id=? AND scope_id=?', [
      reign.id,
      scopeId,
    ]);
  }
  const reignIds = new Map<string, number>();
  for (const reign of draft.reigns) {
    const values = [
      reign.trainer_id,
      reign.starts_on,
      reign.ends_on,
      reign.source_ref,
      reign.notes,
    ];
    if (reign.id === null) {
      const inserted = await runStatement(
        database,
        'INSERT INTO title_reign(trainer_id,starts_on,ends_on,source_ref,notes,scope_id) VALUES (?,?,?,?,?,?)',
        [...values, scopeId],
      );
      reignIds.set(reign.key, inserted.lastInsertId);
      continue;
    }
    await runStatement(
      database,
      'UPDATE title_reign SET trainer_id=?,starts_on=?,ends_on=?,source_ref=?,notes=? WHERE id=? AND scope_id=?',
      [...values, reign.id, scopeId],
    );
    reignIds.set(reign.key, reign.id);
  }
  if (draft.adopt) {
    await runStatement(database, 'UPDATE title_scope SET history_adopted=1 WHERE id=?', [scopeId]);
  }
  return reignIds;
}

/** Makes the current-title table for a scope hold exactly these trainers, keeping unchanged row ids. */
export async function writeTitleProjection(
  database: sqlite3.Database,
  scope: TitleScopeKey,
  trainerIds: readonly number[],
): Promise<void> {
  // TitleKind values are also the current-title table names.
  const table = scope.kind;
  const region = scope.region_id === null ? [] : [scope.region_id];
  const where = region.length ? ' WHERE region_id=?' : '';
  const previous = await queryAll<{ id: number; trainer_id: number }>(
    database,
    `SELECT id,trainer_id FROM ${table}${where}`,
    region,
  );
  const kept = new Set<number>();
  for (const row of previous) {
    if (trainerIds.includes(row.trainer_id) && !kept.has(row.trainer_id)) {
      kept.add(row.trainer_id);
      continue;
    }
    await runStatement(database, `DELETE FROM ${table} WHERE id=?`, [row.id]);
  }
  const insert = region.length
    ? `INSERT INTO ${table}(trainer_id,region_id) VALUES (?,?)`
    : `INSERT INTO ${table}(trainer_id) VALUES (?)`;
  for (const trainerId of trainerIds.filter((id) => !kept.has(id))) {
    await runStatement(database, insert, [trainerId, ...region]);
  }
}
