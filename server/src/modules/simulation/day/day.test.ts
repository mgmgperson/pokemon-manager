import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { playDays } from '../../../testing/play-days';
import { updateMatchTable } from '../../competitions/championships/championship-save';
import { prepareProgress } from '../results/results.repository';
import { saveDiceSeed } from './day.repository';
import { advance } from '../advance/advance.service';
import { playDay } from './day.service';

const FIRST_DAY = '2036-09-05';
/** One overdue match, two on the first day, one on the third and one months later. */
const MATCH_DAYS = ['2036-09-03', FIRST_DAY, FIRST_DAY, '2036-09-07', '2036-12-05'];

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
/** Everyone's PWTR, peaks, matches played and form. */
const standingsIn = (save: sqlite3.Database) =>
  queryAll<{ id: number; pwtr_rating: number | null; peak_rating: number | null; active_status: number; rated_matches: number; form: number; peak_rank: number | null }>(
    save,
    'SELECT trainer.*, progress.* FROM trainer LEFT JOIN trainer_progress progress ON progress.trainer_id = trainer.id ORDER BY id',
  );
/** Battles won and lost, knockouts and faints, over the careers of all Pokemon together. */
async function totalsIn(save: sqlite3.Database): Promise<number[]> {
  const [totals] = await queryAll<Record<string, number>>(
    save,
    'SELECT SUM(battles_won) AS won, SUM(battles_lost) AS lost, SUM(kills) AS kills, SUM(deaths) AS deaths FROM pokemon',
  );
  return Object.values(totals);
}
const clockIn = (save: sqlite3.Database) => queryOne<{ date: string }>(save, 'SELECT "current_date" AS date FROM game_state');

describe('playing a day', { skip: needsTestSave() }, () => {
  it('plays seven single days exactly like one week, championships included', () =>
    withTestSaveCopy((single) =>
      withTestSaveCopy(async (jump) => {
        for (const save of [single, jump]) {
          await bookMatches(save);
          await saveDiceSeed(save, 1, 7);
        }
        await playDays(single, 7);
        const before = await totalsIn(jump);
        const result = await advance(jump, { from: FIRST_DAY, to: 'week' });
        const played = await matchesIn(jump);
        assert.equal(result.date, '2036-09-12');
        assert.equal(result.matches, played.filter(({ winner_id: winner }) => winner !== null).length);
        assert.ok(result.matches > 500);
        assert.deepEqual(await matchesIn(single), played);
        assert.deepEqual(await standingsIn(single), await standingsIn(jump));
        assert.deepEqual(await clockIn(single), await clockIn(jump));
        // Every knockout belongs to one Pokemon and is another's faint.
        const after = await totalsIn(jump);
        const [won, lost, kills, deaths] = after.map((total, index) => total - before[index]);
        const knockouts = played.reduce((total, { score_a: a, score_b: b }) => total + (a ?? 0) + (b ?? 0), 0);
        assert.deepEqual([kills, deaths], [knockouts, knockouts]);
        assert.ok(won > 0 && lost > 0);
        assert.deepEqual(played.slice(0, 5).map(({ winner_id: winner }) => winner !== null), [true, true, true, true, false]);
        for (const { score_a: a, score_b: b } of played.slice(0, 4)) assert.equal(Math.max(a ?? 0, b ?? 0), 6);
      }),
    ));

  it('leaves the save unchanged when a day cannot be finished, and keeps the days before it', () =>
    withTestSaveCopy(async (save) => {
      const trainers = await bookMatches(save);
      const benched = async (trainerId: number, hp: number) =>
        runStatement(save, 'UPDATE pokemon SET current_hp = ? WHERE trainer_id = ?', [hp, trainerId]);
      const snapshot = async () => [await matchesIn(save), await queryAll(save, 'SELECT * FROM game_state'), await queryAll(save, 'SELECT * FROM trainer'), await totalsIn(save)];
      const before = await snapshot();
      // The third match fails after the first two were played.
      await benched(trainers[2], 0);
      await assert.rejects(advance(save, { from: FIRST_DAY, to: 'week' }), /cannot field 6 Pokemon/);
      assert.deepEqual(await snapshot(), before);

      await benched(trainers[2], 100);
      await benched(trainers[3], 0);
      await assert.rejects(advance(save, { from: FIRST_DAY, to: 'week' }), /cannot field 6 Pokemon/);
      assert.deepEqual(await clockIn(save), { date: '2036-09-07' });
      assert.equal((await matchesIn(save)).filter(({ winner_id: winner }) => winner !== null).length, 3);
    }));

  it('gives most trainers a rated match on a winter Saturday, but nobody who is at a championship', () =>
    withTestSaveCopy(async (save) => {
      await bookMatches(save);
      const trainers = await queryAll<{ id: number; pwtr_rating: number | null; peak_rank: number | null }>(save, 'SELECT * FROM trainer');
      const before = new Map(trainers.map(({ id, pwtr_rating: rating }) => [id, rating]));
      const peaks = new Map(trainers.map(({ id, peak_rank: peak }) => [id, peak ?? Infinity]));
      await runStatement(save, `UPDATE game_state SET "current_date" = '2036-11-08'`);
      // Something else kept beside a trainer's form must survive a match.
      await prepareProgress(save);
      await runStatement(save, 'ALTER TABLE trainer_progress ADD COLUMN kept INTEGER');
      await runStatement(save, 'UPDATE trainer_progress SET kept = trainer_id');
      const { matches } = await playDay(save);
      const after = await standingsIn(save);
      const moved = after.filter(({ id, pwtr_rating: rating }) => rating !== (before.get(id) ?? null));
      const active = after.filter(({ active_status: status }) => status === 1);
      assert.ok(moved.length > active.length / 2 && moved.length < active.length);
      assert.ok(moved.every(({ active_status: status }) => status === 1));
      assert.ok(moved.every(({ form }) => form !== 0));
      assert.ok(after.every(({ pwtr_rating: rating, peak_rating: peak }) => rating === null || (peak ?? 0) >= rating));
      const ranked = active.toSorted((a, b) => (b.pwtr_rating ?? 0) - (a.pwtr_rating ?? 0));
      assert.ok(ranked.every(({ id, peak_rank: peak }, index) => (peak ?? Infinity) <= Math.min(index + 1, peaks.get(id) ?? Infinity)));
      assert.ok(ranked.some(({ id, peak_rank: peak }) => (peak ?? Infinity) < (peaks.get(id) ?? Infinity)));
      // New trainers get their first row here; everyone else already had one.
      const lost = await queryAll(save, 'SELECT * FROM trainer_progress WHERE rated_matches >= 60 AND kept IS NOT trainer_id');
      assert.deepEqual(lost, []);

      // The ten at the championship played what was booked there, two of them nothing yet, and no weekly match.
      const away = await queryAll<{ rated_matches: number }>(
        save,
        `SELECT rated_matches FROM trainer_progress WHERE trainer_id IN (SELECT trainer_id FROM team_member WHERE participant_id IN
          (SELECT participant_a_id FROM match UNION SELECT participant_b_id FROM match)) ORDER BY rated_matches`,
      );
      assert.equal(matches, 4);
      assert.deepEqual(away.map(({ rated_matches: played }) => played), [60, 60, 61, 61, 61, 61, 61, 61, 61, 61]);
      assert.equal((await matchesIn(save)).length, MATCH_DAYS.length);
    }));
});
