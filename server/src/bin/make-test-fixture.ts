import { existsSync } from 'fs';
import { mkdir, rm } from 'fs/promises';
import { dirname, resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../infrastructure/database/sqlite';
import { makeWorkingCopy } from '../modules/competitions/tours/season-tour-run';
import { TEST_SAVE } from '../testing/fixture';

// Freezes a copy of a save (and its unfinished title-history sidecar) for the
// tests that need world data. Snapshots depend on it, so it is only replaced
// on request; the source save is opened read-only.
const USAGE = 'Usage: npm run test:fixture -- --database <save.sqlite> [--replace]';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { database: { type: 'string' }, replace: { type: 'boolean', default: false } },
  });
  if (!values.database) throw new Error(USAGE);
  if (existsSync(TEST_SAVE) && !values.replace) {
    throw new Error(`${TEST_SAVE} exists; pass --replace and then update the snapshots`);
  }
  const out = dirname(TEST_SAVE);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const sourcePath = resolve(values.database);
  const source = await openDatabase(sourcePath, sqlite3.OPEN_READONLY);
  try {
    console.log(`Test save: ${await makeWorkingCopy(source, sourcePath, out)}`);
  } finally {
    await closeDatabase(source);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
