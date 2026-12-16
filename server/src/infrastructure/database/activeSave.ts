import sqlite3 from 'sqlite3';
import { resolve } from 'path';
import { updateSaveLastPlayedAt } from './metaDatabase';
import { closeDatabase, openDatabase, waitWhenBusy } from './sqlite';
import { requireCityLocationSchema } from './cityLocationSchema';
import { inspectTrainerPeakSchema } from './trainerPeakSchema';
import { RequestError } from '../http/request-error';

let activeDatabase: sqlite3.Database | null = null;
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
}

export function getActiveDB(): sqlite3.Database {
  if (!activeDatabase) {
    throw new RequestError(409, 'No save currently selected');
  }

  return activeDatabase;
}
