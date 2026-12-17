import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { keepNewestBackups } from './backupRotation';

describe('backup rotation', () => {
  it('keeps the newest matching backups and leaves other files alone', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'pokemon-backups-'));
    try {
      const files = [
        'before-tour-batch-2031-a.sqlite',
        'before-tour-batch-2030-b.sqlite',
        'before-tour-batch-2031-c.sqlite',
        'before-tour-batch-2029-d.sqlite',
        'before-albert-e4-fix.sqlite',
        'before-tour-batch-notes.txt',
      ];
      // Written in list order, one second apart, so later entries are newer.
      for (const [index, name] of files.entries()) {
        const path = join(folder, name);
        await writeFile(path, '');
        await utimes(path, 1000 + index, 1000 + index);
      }
      const removed = await keepNewestBackups(folder, 'before-tour-batch-', 2);
      assert.deepEqual(removed.toSorted((a, b) => a.localeCompare(b)), ['before-tour-batch-2030-b.sqlite', 'before-tour-batch-2031-a.sqlite']);
      assert.deepEqual((await readdir(folder)).toSorted((a, b) => a.localeCompare(b)), [
        'before-albert-e4-fix.sqlite',
        'before-tour-batch-2029-d.sqlite',
        'before-tour-batch-2031-c.sqlite',
        'before-tour-batch-notes.txt',
      ]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
