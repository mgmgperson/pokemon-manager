import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { setActiveTrainer } from '../../gameplay/game-state/game-state.repository';
import { advance } from '../advance/advance.service';
import { saveDiceSeed } from '../day/day.repository';

const LAST_DAY = '2036-10-31';
const NEW_SEASON = '2036-11-01';

const activeTrainers = async (save: sqlite3.Database): Promise<number | undefined> =>
  (await queryOne<{ count: number }>(save, 'SELECT COUNT(*) AS count FROM trainer WHERE active_status = 1'))?.count;

const seats = (save: sqlite3.Database): Promise<unknown[]> =>
  queryAll(
    save,
    `SELECT trainer_id FROM (SELECT trainer_id FROM champion UNION SELECT trainer_id FROM elite_four UNION SELECT trainer_id FROM gym_leader)
    JOIN trainer ON trainer.id = trainer_id WHERE active_status = 1 ORDER BY 1`,
  );

/** Everyone who joined, with their Pokemon. */
const newcomers = (save: sqlite3.Database) =>
  queryAll<{ id: number; overall: number; pokemon: number; species: number }>(
    save,
    `SELECT trainer.id, trainer.fname, trainer.lname, trainer.birthdate, trainer.pwtr_rating, rating.overall_rating AS overall,
      COUNT(*) AS pokemon, COUNT(DISTINCT pokemon.species_id) AS species, SUM(pokemon.level) AS levels
    FROM trainer_progress progress JOIN trainer ON trainer.id = progress.trainer_id JOIN rating ON rating.trainer_id = trainer.id
      JOIN pokemon ON pokemon.trainer_id = trainer.id
    WHERE progress.joined_on = '${LAST_DAY}' GROUP BY trainer.id ORDER BY trainer.id`,
  );

/** Plays the last day of a season. */
async function endSeason(save: sqlite3.Database): Promise<void> {
  await runStatement(save, `UPDATE game_state SET "current_date" = '${LAST_DAY}'`);
  await saveDiceSeed(save, 1, 7);
  const { date } = await advance(save, { from: LAST_DAY, to: 'week' });
  assert.equal(date, NEW_SEASON);
}

describe('the end of a season', { skip: needsTestSave() }, () => {
  it('replaces whoever leaves, keeps everyone with a title or gym, and gives the same people again', () =>
    withTestSaveCopy(async (save) => {
      const before = { active: await activeTrainers(save), seats: await seats(save) };
      await endSeason(save);
      assert.deepEqual({ active: await activeTrainers(save), seats: await seats(save) }, before);
      const arrived = await newcomers(save);
      assert.ok(arrived.length > 50, String(arrived.length));
      for (const { id, pokemon, species } of arrived) assert.ok(pokemon >= 6 && species === pokemon, String(id));
      const stillEntered = await queryAll(
        save,
        `SELECT member.trainer_id FROM team_member member JOIN tournament_participant entrant ON entrant.id = member.participant_id
          JOIN stage_event stage ON stage.id = entrant.stage_event_id JOIN tournament_event event ON event.id = stage.tournament_event_id
          JOIN trainer ON trainer.id = member.trainer_id
        WHERE event.start_date >= '${NEW_SEASON}' AND trainer.active_status = 0`,
      );
      assert.deepEqual(stillEntered, []);

      await withTestSaveCopy(async (other) => {
        await endSeason(other);
        assert.deepEqual(await newcomers(other), arrived);
      });
    }));

  it('says so when the played trainer retires, and plays on only as someone else', () =>
    withTestSaveCopy(async (save) => {
      await endSeason(save);
      const gone = await queryOne<{ id: number }>(save, 'SELECT trainer_id AS id FROM trainer_progress WHERE left_on IS NOT NULL ORDER BY trainer_id');
      await withTestSaveCopy(async (other) => {
        await setActiveTrainer(other, gone?.id ?? 0);
        await endSeason(other);
        const message = await queryOne<{ body: string }>(other, "SELECT body FROM message WHERE sender = 'Summary'");
        assert.match(message?.body ?? '', /^.+\nRetired\. Choose Play as/);
        assert.match(message?.body ?? '', /Season’s end\n\d+ trainers retired and \d+ new ones joined/);
        await assert.rejects(advance(other, { from: NEW_SEASON, to: 'day' }), /has retired/);
        await setActiveTrainer(other, 1);
        assert.equal((await advance(other, { from: NEW_SEASON, to: 'day' })).date, '2036-11-02');
      });
    }));
});
