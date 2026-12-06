import { open, realpath } from 'fs/promises';
import { resolve } from 'path';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, runInTransaction, runStatement } from '../infrastructure/database/sqlite';
import { peakSchemaSnapshot } from '../infrastructure/database/trainerPeakSchema';
import { checkDatabaseIntegrity, inspectTitleHistorySchema, transitionTitleHistorySchema } from '../infrastructure/database/titleHistorySchema';

function options(argumentsList: string[]): { databasePath: string; backupPath?: string; apply: boolean } {
  const values = new Map<string, string>();
  let apply = false;
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === '--apply-schema' && !apply) { apply = true; continue; }
    if (!['--database', '--backup'].includes(argument) || values.has(argument)) throw new Error(`Unknown or repeated argument: ${argument}`);
    const value = argumentsList[++index];
    if (!value || value.startsWith('--')) throw new Error(`${argument} requires a path`);
    values.set(argument, resolve(value));
  }
  const databasePath = values.get('--database');
  const backupPath = values.get('--backup');
  if (!databasePath) throw new Error('--database is required; there is no default save');
  if (apply !== !!backupPath) throw new Error('--apply-schema and --backup <new-backup-path> must be used together');
  return { databasePath, backupPath, apply };
}

async function main(): Promise<void> {
  const input = options(process.argv.slice(2));
  const databasePath = await realpath(input.databasePath);
  const database = await openDatabase(databasePath, input.apply ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  let backup: sqlite3.Database | null = null;
  let applied = false;
  let backupSnapshot: string | null = null;
  try {
    await runStatement(database, 'PRAGMA foreign_keys = ON');
    const before = await runInTransaction(database, () => inspectTitleHistorySchema(database));
    if (input.apply && (!before.hasTitleHistory || !before.hasTourReignDrafts)) {
      await checkDatabaseIntegrity(database);
      const reservation = await open(input.backupPath!, 'wx');
      await reservation.close();
      // SQLite makes a standalone consistent copy, including committed WAL contents.
      await runStatement(database, 'VACUUM INTO ?', [input.backupPath!]);
      backup = await openDatabase(input.backupPath!, sqlite3.OPEN_READONLY);
      await checkDatabaseIntegrity(backup);
      backupSnapshot = await peakSchemaSnapshot(backup);
      applied = await transitionTitleHistorySchema(database, backup);
    }
    process.stdout.write(`${JSON.stringify({ databasePath, applied,
      backupPath: backup ? input.backupPath : null, backupSnapshot,
      ...await runInTransaction(database, () => inspectTitleHistorySchema(database)) }, null, 2)}\n`);
  } finally {
    if (backup) await closeDatabase(backup);
    await closeDatabase(database);
  }
}

if (require.main === module) main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.stderr.write('Usage: npx ts-node src/bin/transition-title-history.ts --database <path> [--apply-schema --backup <new-backup-path>]\n');
  process.exitCode = 1;
});
