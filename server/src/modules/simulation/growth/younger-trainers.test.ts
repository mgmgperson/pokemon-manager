import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { Fields } from '../../../reference-data/enums/fields';
import { queryAll, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { loadTeams } from '../../battling/singles/singles-teams';
import { lowerYoungerTrainers, planYoungerTrainers, youngerTrainersCsv } from './younger-trainers';

/** How strong each trainer's best six are on a field. */
async function strengths(save: sqlite3.Database, ids: readonly number[], field: Fields): Promise<Map<number, number>> {
  const teams = await loadTeams(save, ids, { field, rules: { teamSize: 6, legendaryLimit: 2 } });
  return new Map([...teams].map(([id, team]) => [id, team.reduce((sum, { power }) => sum + power, 0)]));
}

describe('lowering younger trainers', { skip: needsTestSave() }, () => {
  it('lowers children by age, makes each of them weaker everywhere, and works only once', () =>
    withTestSaveCopy(async (save) => {
      // A few dozen trainers are enough, and much faster.
      await runStatement(save, 'UPDATE trainer SET active_status = 0 WHERE id % 40 <> 0');
      const lowered = await planYoungerTrainers(save);
      const ids = lowered.map(({ id }) => id);
      assert.ok(ids.length > 20);
      for (const { age, overall, points } of lowered) {
        assert.ok(age < 23, String(age));
        if (age < 13 && overall < 72) assert.ok(points > 6 && points < 12, `${String(age)}: ${String(points)}`);
      }
      const others = () => queryAll(save, `SELECT trainer.*, pokemon.level FROM trainer JOIN pokemon ON pokemon.trainer_id = trainer.id WHERE trainer.id NOT IN (${ids.join()})`);
      const [untouched, neutral, icy] = [await others(), await strengths(save, ids, Fields.NEUTRAL), await strengths(save, ids, Fields.ICY)];

      const list = youngerTrainersCsv(lowered);
      await runInTransaction(save, () => lowerYoungerTrainers(save, list));
      assert.deepEqual(await others(), untouched);
      for (const [field, before] of [[Fields.NEUTRAL, neutral], [Fields.ICY, icy]] as const)
        for (const [id, strength] of await strengths(save, ids, field)) assert.ok(strength <= (before.get(id) ?? 0), `${String(id)} on ${Fields[field]}`);
      const wrong = await queryAll(save, 'SELECT id FROM trainer WHERE active_status = 1 AND peak_rating < pwtr_rating UNION SELECT id FROM pokemon WHERE level < level_met_at');
      assert.deepEqual(wrong, []);

      await assert.rejects(runInTransaction(save, () => lowerYoungerTrainers(save, list)), /no longer matches/);
    }));
});
