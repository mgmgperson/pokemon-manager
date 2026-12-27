import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { closeDatabase, openDatabase, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { findBrokenRules } from './trial-checks';
import { runTrial } from './trial';

const DATES = { from: '2036-08-01', now: '2036-09-27' };
const LAST_MATCH = '(SELECT MAX(id) FROM match WHERE winner_id IS NOT NULL)';
const PLAYED = `(SELECT id FROM tournament_event WHERE status = 'completed' AND start_date >= '${DATES.from}' ORDER BY id LIMIT 1)`;
const WINNER = `(SELECT award.id FROM trainer_badge award JOIN badge ON badge.id = badge_id AND badge.code LIKE '%_winner' WHERE source_event_id = ${PLAYED})`;
const QUALIFYING = `(SELECT stage.id FROM stage_event stage JOIN stage_template template ON template.id = stage_template_id AND stage_type = 'swiss' WHERE tournament_event_id = ${PLAYED})`;
const ENTRANT = `(SELECT member.id FROM team_member member JOIN tournament_participant entrant ON entrant.id = participant_id WHERE stage_event_id = ${QUALIFYING} ORDER BY seed LIMIT 1)`;

/** One way to break the world for each rule, and the rule that has to notice. */
const BREAKS: readonly [string, string][] = [
  ['Every match due has been played', `UPDATE match SET winner_id = NULL WHERE id = ${LAST_MATCH}`],
  ['Every winner was in the match and has the higher score', `UPDATE match SET score_a = score_b, score_b = score_a WHERE id = ${LAST_MATCH}`],
  ['Every winner was in the match and has the higher score', `UPDATE match SET winner_id = (SELECT MIN(id) FROM tournament_participant) WHERE id = ${LAST_MATCH}`],
  ['Every championship that is over has one winner', `DELETE FROM trainer_badge WHERE id = ${WINNER}`],
  ['The winner badge belongs to whoever won the final', `UPDATE trainer_badge SET trainer_id = trainer_id + 1 WHERE id = ${WINNER}`],
  ['Every championship on the calendar was held', `UPDATE tournament_event SET status = 'canceled' WHERE id = ${PLAYED}`],
  ['Nobody enters where they have already won', `UPDATE team_member SET trainer_id = (SELECT trainer_id FROM trainer_badge WHERE awarded_at < '2036-01'
    AND badge_id = (SELECT badge_id FROM trainer_badge WHERE id = ${WINNER}) LIMIT 1) WHERE id = ${ENTRANT}`],
  ['Nobody shares a title', 'INSERT INTO champion(trainer_id, region_id) SELECT trainer_id, region_id FROM elite_four LIMIT 1'],
  ['Every title keeps an active holder who agrees with the title history', 'UPDATE elite_four SET trainer_id = (SELECT trainer_id FROM champion LIMIT 1) WHERE id = (SELECT MIN(id) FROM elite_four)'],
  ['Nothing decided before the trial has changed', 'DELETE FROM trainer_badge WHERE id = (SELECT MIN(id) FROM trainer_badge)'],
];

describe('a trial', { skip: needsTestSave() }, () => {
  it('plays a copy, leaves the save alone and notices broken rules', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'pokemon-trial-'));
    try {
      const copy = join(folder, 'trial.sqlite');
      const report = await runTrial({ source: TEST_SAVE, copy, until: '2036-09-27' });
      assert.match(report, /# Trial: 2036-08-01 to 2036-09-27/);
      assert.match(report, /## Rules\n\nNone broken\./);
      assert.match(report, /byte for byte the same/);

      const original = await openDatabase(TEST_SAVE);
      const trial = await openDatabase(copy);
      for (const [rule, statement] of BREAKS) {
        const noticed = await runInTransaction(
          trial,
          async () => {
            assert.equal((await runStatement(trial, statement)).changes, 1, statement);
            return (await findBrokenRules(original, trial, DATES)).map((broken) => broken.rule);
          },
          { rollbackOnSuccess: true },
        );
        assert.ok(noticed.includes(rule), `${rule}: ${statement}`);
      }
      await closeDatabase(trial);
      await closeDatabase(original);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
