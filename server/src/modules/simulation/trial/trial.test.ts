import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { closeDatabase, openDatabase, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { findBrokenRules } from './trial-checks';
import { runTrial } from './trial';

describe('a trial', { skip: needsTestSave() }, () => {
  it('plays a copy, leaves the save alone and notices broken rules', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'pokemon-trial-'));
    try {
      const copy = join(folder, 'trial.sqlite');
      const report = await runTrial({ source: TEST_SAVE, copy, until: '2036-09-10' });
      assert.match(report, /# Trial: 2036-08-01 to 2036-09-10/);
      assert.match(report, /## Rules\n\nNone broken\./);
      assert.match(report, /byte for byte the same/);

      const original = await openDatabase(TEST_SAVE);
      const trial = await openDatabase(copy);
      await runStatement(trial, 'UPDATE match SET winner_id = NULL WHERE id = (SELECT MAX(id) FROM match WHERE winner_id IS NOT NULL)');
      await runStatement(trial, 'DELETE FROM trainer_badge WHERE id = (SELECT MIN(id) FROM trainer_badge)');
      const broken = await findBrokenRules(original, trial, { from: '2036-08-01', now: '2036-09-10' });
      await closeDatabase(trial);
      await closeDatabase(original);
      assert.deepEqual(
        broken.map(({ rule, count }) => [rule, count]),
        [['Every match due has been played', 1], ['Nothing decided before the trial has changed', 1]],
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
