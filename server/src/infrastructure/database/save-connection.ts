import { createHash } from 'crypto';
import sqlite3 from 'sqlite3';
import { RequestError } from '../http/request-error';
import {
  closeDatabase,
  openDatabase,
  queryAll,
  runInTransaction,
  runStatement,
  waitWhenBusy,
} from './sqlite';

export const contentDigest = (value: unknown): string =>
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

export interface SaveConnectionOptions {
  /** Defaults to on. */
  foreignKeys?: boolean;
  /** Roll back even when the work succeeds, e.g. for a dry run. */
  rollbackOnSuccess?: boolean;
}

/**
 * For writes that used to run on the shared selected-save handle, which never
 * enabled foreign keys. Turning them on is a separate decision (change 021).
 */
export const WITHOUT_FOREIGN_KEYS: SaveConnectionOptions = { foreignKeys: false };

/**
 * Runs work in its own transaction on a separate connection to the selected save,
 * isolated from unrelated requests that share the selected-save handle.
 */
export async function withSaveConnection<T>(
  selected: sqlite3.Database,
  write: boolean,
  work: (database: sqlite3.Database) => Promise<T>,
  options: SaveConnectionOptions = {},
): Promise<T> {
  const file = await saveFilePath(selected);
  if (!file) throw new RequestError(409, 'Select a file-backed save first');
  const database = await openDatabase(file, write ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    waitWhenBusy(database);
    if (options.foreignKeys ?? true) await runStatement(database, 'PRAGMA foreign_keys=ON');
    return await runInTransaction(database, () => work(database), {
      immediate: write,
      rollbackOnSuccess: options.rollbackOnSuccess,
    });
  } catch (error) {
    if (isBusy(error)) {
      throw new RequestError(
        409,
        'The save changed or is busy. Refresh and review again; your draft is retained.',
      );
    }
    throw error;
  } finally {
    await closeDatabase(database);
  }
}
