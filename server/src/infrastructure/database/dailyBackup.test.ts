import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { ensureDailyBackup } from './dailyBackup';
import { closeDatabase, openDatabase, runStatement } from './sqlite';

describe('daily backup', () => {
  it('backs up once a day and keeps the newest three days', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'pokemon-daily-backup-'));
    const path = join(folder, 'db.sqlite');
    const save = await openDatabase(path, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE);
    const backUp = (day: number, hour: number): Promise<string | null> =>
      ensureDailyBackup(save, path, 'before-tour-batch', new Date(2026, 11, day, hour));
    try {
      await runStatement(save, 'CREATE TABLE kept(id INTEGER)');
      assert.equal(await backUp(1, 9), join(folder, 'backups', 'before-tour-batch-db@2026-12-01.sqlite'));
      assert.equal(await backUp(1, 23), null);
      for (const day of [2, 3, 4]) await backUp(day, 9);
      assert.deepEqual((await readdir(join(folder, 'backups'))).toSorted((a, b) => a.localeCompare(b)), [
        'before-tour-batch-db@2026-12-02.sqlite',
        'before-tour-batch-db@2026-12-03.sqlite',
        'before-tour-batch-db@2026-12-04.sqlite',
      ]);
    } finally {
      await closeDatabase(save);
      await rm(folder, { recursive: true, force: true });
    }
  });
});
