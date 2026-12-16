import { existsSync } from 'fs';
import { copyFile, mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import type sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../infrastructure/database/sqlite';

/** Frozen save copy for tests that need world data; made by `npm run test:fixture`. */
export const TEST_SAVE = resolve(__dirname, '../../../database/fixtures/save-copy.sqlite');

/** Skip reason for a test that needs the frozen save, or false when it exists. */
export const needsTestSave = (): string | false =>
  existsSync(TEST_SAVE) ? false : 'no test save; run npm run test:fixture -- --database <save>';

/** Runs work on a disposable, writable copy of the test save, opened like the selected save. */
export async function withTestSaveCopy<T>(work: (save: sqlite3.Database) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'pokemon-test-save-'));
  const file = join(directory, 'save.sqlite');
  await copyFile(TEST_SAVE, file);
  const save = await openDatabase(file);
  try {
    return await work(save);
  } finally {
    await closeDatabase(save);
    await rm(directory, { recursive: true, force: true });
  }
}
