import sqlite3 from 'sqlite3';
import { resolve } from 'path';
import { updateSaveLastPlayedAt } from './metaDatabase';
import { closeDatabase, openDatabase, waitWhenBusy } from './sqlite';
import { requireCityLocationSchema } from './cityLocationSchema';
import { inspectTrainerPeakSchema } from './trainerPeakSchema';
import { RequestError } from '../http/request-error';

let activeDatabase: sqlite3.Database | null = null;
let activeCode: string | null = null;
const databaseCache = new Map<string, sqlite3.Database>();
const serverDirectory = resolve(__dirname, '../../..');

export async function setActiveSave(code: string, databasePath: string): Promise<void> {
  const resolvedDatabasePath = resolve(serverDirectory, databasePath);
  let database = databaseCache.get(resolvedDatabasePath);
  let openedConnection = false;

  if (!database) {
    database = await openDatabase(resolvedDatabasePath);
    waitWhenBusy(database);
    databaseCache.set(resolvedDatabasePath, database);
    openedConnection = true;
  }

  try {
    await requireCityLocationSchema(database);
    await inspectTrainerPeakSchema(database);
    await updateSaveLastPlayedAt(code);
  } catch (error) {
    if (openedConnection) {
      databaseCache.delete(resolvedDatabasePath);
      await closeDatabase(database);
    }

    throw error;
  }

  activeDatabase = database;
  activeCode = code;
}

export function getActiveDB(): sqlite3.Database {
  if (!activeDatabase) {
    throw new RequestError(409, 'No save currently selected');
  }

  return activeDatabase;
}

/** The open save's code on the save list. */
export const getActiveSaveCode = (): string | null => activeCode;

/** The open save, if it is the one the page shows: all tabs share one, and another tab may have opened a different save. */
export function getActiveDBFor(code: unknown): sqlite3.Database {
  const database = getActiveDB();
  if (code !== activeCode) throw new RequestError(409, 'Another save was opened since. Nothing was done.');
  return database;
}
