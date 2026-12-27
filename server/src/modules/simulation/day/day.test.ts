import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { updateMatchTable } from '../../competitions/championships/championship-save';
import { saveDiceSeed } from './day.repository';
import { advanceDays, playDay } from './day.service';

const FIRST_DAY = '2036-09-05';
/** One overdue match, two on the first day, one on the third and one after the ten days. */
const MATCH_DAYS = ['2036-09-03', FIRST_DAY, FIRST_DAY, '2036-09-07', '2036-10-05'];

/** Books matches between the top trainers, and returns the trainer in each match's first place. */
async function bookMatches(save: sqlite3.Database): Promise<number[]> {
  await updateMatchTable(save);
  await runStatement(save, 'UPDATE game_state SET "current_date" = ?', [FIRST_DAY]);
  const { lastInsertId: eventId } = await runStatement(
    save,
    "INSERT INTO tournament_event(template_id, start_date, status) VALUES (1, '2036-08-01', 'ongoing')",
  );
  const { lastInsertId: stageId } = await runStatement(
    save,
    `INSERT INTO stage_event(tournament_event_id, stage_template_id)
      SELECT ?, id FROM stage_template WHERE tournament_template_id = 1 AND participants = 32`,
    [eventId],
  );
  const trainers = await queryAll<{ id: number }>(
    save,
    'SELECT id FROM trainer WHERE active_status = 1 ORDER BY pwtr_rating DESC, id LIMIT ?',
    [2 * MATCH_DAYS.length],
  );
  const entrants: number[] = [];
  for (const { id } of trainers) {
    const { lastInsertId } = await runStatement(save, 'INSERT INTO tournament_participant(stage_event_id) VALUES (?)', [stageId]);
    await runStatement(save, 'INSERT INTO team_member(participant_id, trainer_id) VALUES (?, ?)', [lastInsertId, id]);
    entrants.push(lastInsertId);
  }
  for (const [index, day] of MATCH_DAYS.entries())
    await runStatement(
      save,
      'INSERT INTO match(stage_event_id, participant_a_id, participant_b_id, scheduled_at) VALUES (?, ?, ?, ?)',
      [stageId, entrants[2 * index], entrants[2 * index + 1], day],
    );
  return trainers.filter((_, index) => index % 2 === 0).map(({ id }) => id);
}

const matchesIn = (save: sqlite3.Database) =>
  queryAll<{ winner_id: number | null; score_a: number | null; score_b: number | null }>(save, 'SELECT * FROM match ORDER BY id');
const clockIn = (save: sqlite3.Database) => queryOne<{ date: string }>(save, 'SELECT "current_date" AS date FROM game_state');

describe('playing a day', { skip: needsTestSave() }, () => {
  it('plays ten single days exactly like one ten-day jump, championships included', () =>
    withTestSaveCopy((single) =>
      withTestSaveCopy(async (jump) => {
        for (const save of [single, jump]) {
          await bookMatches(save);
          await saveDiceSeed(save, 1, 7);
        }
        for (let day = 0; day < 10; day += 1) await playDay(single);
        const result = await advanceDays(jump, { days: 10 });
        const played = await matchesIn(jump);
        assert.equal(result.date, '2036-09-15');
        assert.equal(result.matches, played.filter(({ winner_id: winner }) => winner !== null).length);
        assert.ok(result.matches > 1000);
        assert.deepEqual(await matchesIn(single), played);
        assert.deepEqual(await clockIn(single), await clockIn(jump));
        assert.deepEqual(played.slice(0, 5).map(({ winner_id: winner }) => winner !== null), [true, true, true, true, false]);
        for (const { score_a: a, score_b: b } of played.slice(0, 4)) assert.equal(Math.max(a ?? 0, b ?? 0), 6);
      }),
    ));

  it('leaves the save unchanged when a day cannot be finished, and keeps the days before it', () =>
    withTestSaveCopy(async (save) => {
      const trainers = await bookMatches(save);
      const benched = async (trainerId: number, hp: number) =>
        runStatement(save, 'UPDATE pokemon SET current_hp = ? WHERE trainer_id = ?', [hp, trainerId]);
      const before = [await matchesIn(save), await queryAll(save, 'SELECT * FROM game_state')];
      // The third match fails after the first two were played.
      await benched(trainers[2], 0);
      await assert.rejects(advanceDays(save, { days: 3 }), /cannot field 6 Pokemon/);
      assert.deepEqual([await matchesIn(save), await queryAll(save, 'SELECT * FROM game_state')], before);

      await benched(trainers[2], 100);
      await benched(trainers[3], 0);
      await assert.rejects(advanceDays(save, { days: 3 }), /cannot field 6 Pokemon/);
      assert.deepEqual(await clockIn(save), { date: '2036-09-07' });
      assert.equal((await matchesIn(save)).filter(({ winner_id: winner }) => winner !== null).length, 3);
    }));
});
