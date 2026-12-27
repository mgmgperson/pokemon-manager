import { open } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, runStatement, waitWhenBusy } from './sqlite';
import { checkDatabaseIntegrity } from './titleHistorySchema';

/** Copies the save to a new file (never overwriting one) and checks both copies' integrity. */
export async function createVerifiedBackup(database: sqlite3.Database, backupPath: string): Promise<void> {
  await checkDatabaseIntegrity(database);
  const reservation = await open(backupPath, 'wx');
  await reservation.close();
  // SQLite writes a standalone consistent copy, including committed WAL contents.
  await runStatement(database, 'VACUUM INTO ?', [backupPath]);
  const backup = await openDatabase(backupPath, sqlite3.OPEN_READONLY);
  try {
    await checkDatabaseIntegrity(backup);
  } finally {
    await closeDatabase(backup);
  }
}

/** Copies a save to a new file. Safe while days are being played on it, which copying the file is not. */
export async function copySave(savePath: string, copyPath: string): Promise<void> {
  const database = await openDatabase(savePath, sqlite3.OPEN_READONLY);
  try {
    waitWhenBusy(database);
    await runStatement(database, 'VACUUM INTO ?', [copyPath]);
  } finally {
    await closeDatabase(database);
  }
}
