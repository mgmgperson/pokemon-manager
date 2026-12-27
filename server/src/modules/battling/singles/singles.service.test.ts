import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { simulateBattle } from '../../../engines/battling/battle-engine';
import { pickTeam, trainerBattleRating } from '../../../engines/battling/team-picker';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';
import { Fields } from '../../../reference-data/enums/fields';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { findBattlePokemon, findSinglesRatings } from './singles.repository';
import { runSingles6v6Battle } from './singles.service';

describe('singles battles on a real save', { skip: needsTestSave() }, () => {
  it('lets the best trainer beat ranks around 200 about 95% of the time', () =>
    withTestSaveCopy(async (save) => {
      const ranked = await queryAll<{ id: number }>(
        save,
        'SELECT id FROM trainer WHERE active_status = 1 ORDER BY pwtr_rating DESC LIMIT 210',
      );
      const ids = [ranked[0], ...ranked.slice(190)].map(({ id }) => id);
      const rosters = await findBattlePokemon(save, ids);
      const allRatings = await findSinglesRatings(save, ids, Fields.NEUTRAL, 'sixes_rating');
      const [best, ...opponents] = ids.map((id) => {
        const ratings = allRatings.get(id);
        assert.ok(ratings);
        const rules = { teamSize: 6, legendaryLimit: 0 };
        return pickTeam({ roster: rosters.get(id) ?? [], field: Fields.NEUTRAL, trainerRating: trainerBattleRating(ratings), rules });
      });
      const random = seededRandom('top against 200');
      const wins = opponents.flatMap((opponent) =>
        Array.from({ length: 100 }, () => simulateBattle({ teams: [best, opponent], random }).winner).filter((winner) => winner === 0),
      ).length;
      const share = wins / (opponents.length * 100);
      assert.ok(share > 0.92 && share < 0.99, `won ${(100 * share).toFixed(1)}%`);
    }));

  it('names the winner by id and explains a battle it cannot play', () =>
    withTestSaveCopy(async (save) => {
      const result = await runSingles6v6Battle(save, 'Neutral', 1, 2);
      assert.ok([1, 2].includes(result.winner_id));
      assert.equal(Math.max(...result.score), 6);
      assert.equal(result.log.at(-1)?.startsWith(`${result.winner} wins 6-`), true);
      await runStatement(save, 'DELETE FROM pokemon WHERE trainer_id = 2 AND id NOT IN (SELECT id FROM pokemon WHERE trainer_id = 2 LIMIT 1)');
      const short = await runSingles6v6Battle(save, 'NEUTRAL', 1, 2);
      assert.equal(short.winner_id, 1);
      assert.equal(short.log.at(-1), `${short.winner} wins 1-${String(short.score[1])}!`);
      await assert.rejects(runSingles6v6Battle(save, 'NOWHERE', 1, 2), /Unsupported battle field/);
      await assert.rejects(runSingles6v6Battle(save, 'NEUTRAL', 1, 99_999_999), /no trainer/);
    }));
});
