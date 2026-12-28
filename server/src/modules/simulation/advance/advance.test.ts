import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { saveFilePath } from '../../../infrastructure/database/save-connection';
import { closeDatabase, openDatabase, queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { copySave } from '../../../infrastructure/database/verifiedBackup';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { playDays } from '../../../testing/play-days';
import { setActiveTrainer } from '../../gameplay/game-state/game-state.repository';
import { getSeasonCalendar } from '../calendar/calendar.service';
import { saveDiceSeed } from '../day/day.repository';
import { advance } from './advance.service';
import { isPlaying, stopPlaying } from './skip';

const messages = (save: sqlite3.Database) =>
  queryAll<{ id: number; sent_at: string; body: string }>(save, "SELECT * FROM message WHERE sender = 'Summary' ORDER BY id");

describe('advancing', { skip: needsTestSave() }, () => {
  it('plays nothing for a second click or an old date', () =>
    withTestSaveCopy(async (save) => {
      const clicks = [1, 2].map(() => advance(save, { from: '2036-08-01', to: 'day' }));
      const outcomes = await Promise.allSettled(clicks);
      assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
      await assert.rejects(advance(save, { from: '2036-08-01', to: 'day' }), /already at 2036-08-02/);
      assert.equal((await getSeasonCalendar(save, {})).date, '2036-08-02');
    }));

  it('backs a save up before its first day, but not a clone', () =>
    withTestSaveCopy(async (save) => {
      const folder = dirname((await saveFilePath(save)) ?? '');
      const clonePath = join(folder, 'save_clone_1.sqlite');
      await copySave(join(folder, 'save.sqlite'), clonePath);
      const clone = await openDatabase(clonePath);
      await advance(clone, { from: '2036-08-01', to: 'day' });
      await closeDatabase(clone);
      assert.equal(existsSync(join(folder, 'backups')), false);
      await advance(save, { from: '2036-08-01', to: 'day' });
      assert.match((await readdir(join(folder, 'backups'))).join(), /^before-playing-save@[\d-]+\.sqlite$/);
    }));

  it('stops a skip after the day being played, with a summary of the days so far', () =>
    withTestSaveCopy(async (save) => {
      await runStatement(save, `UPDATE game_state SET "current_date" = '2036-11-08'`);
      await saveDiceSeed(save, 1, 7);
      const skip = advance(save, { from: '2036-11-08', to: 'season' });
      assert.ok(isPlaying(save));
      await stopPlaying(save);
      const { date, message_id: messageId } = await skip;
      assert.equal(date, '2036-11-09');
      assert.equal(isPlaying(save), false);
      const [summary, ...others] = await messages(save);
      assert.deepEqual([summary.id, summary.sent_at, others.length], [messageId, date, 0]);
      assert.match(summary.body, /Weekly matches: (1 won, 0 lost\n• Nov 8: beat|0 won, 1 lost\n• Nov 8: lost to) .+ \d–\d/);
    }));

  it('stops before the played trainer battles, plays that match next, and sums it up in the inbox', () =>
    withTestSaveCopy(async (save) => {
      await runStatement(save, `UPDATE game_state SET "current_date" = '2036-09-06'`);
      await saveDiceSeed(save, 1, 7);
      await playDays(save, 1);
      // Play as someone who signed up for Silver, which starts the next day.
      const entrant = await queryOne<{ id: number }>(
        save,
        `SELECT member.trainer_id AS id FROM team_member member
          JOIN tournament_participant entrant ON entrant.id = member.participant_id JOIN stage_event stage ON stage.id = entrant.stage_event_id
          JOIN tournament_event event ON event.id = stage.tournament_event_id WHERE event.start_date = '2036-09-08' ORDER BY member.trainer_id LIMIT 1`,
      );
      assert.equal(await setActiveTrainer(save, entrant?.id ?? 0), true);
      const stop = await advance(save, { from: '2036-09-07', to: 'next' });
      assert.equal(stop.date, '2036-09-08');
      assert.equal(stop.message_id, null);
      assert.match(stop.match_today ?? '', /^Silver Conference, Qualifying: against ./);
      const calendar = await getSeasonCalendar(save, {});
      const silver = calendar.championships.find(({ starts_on: starts }) => starts === '2036-09-08');
      assert.deepEqual([silver?.status, silver?.stage, silver?.entered, calendar.match_today], ['ongoing', 'Qualifying', 1, stop.match_today]);

      const next = await advance(save, { from: '2036-09-08', to: 'next' });
      assert.equal(next.date, '2036-09-09');
      const month = await advance(save, { from: '2036-09-09', to: 'month' });
      assert.equal(month.date, '2036-10-01');
      const [first, last, ...others] = await messages(save);
      assert.deepEqual([first.id, last.id, others.length], [next.message_id, month.message_id, 0]);
      assert.match(first.body, /• Sep 8, Silver Conference, Qualifying: (beat|lost to) .+ \d–\d/);
      assert.equal(last.sent_at, '2036-10-01');
      const winner = await queryOne<{ name: string }>(
        save,
        `SELECT trainer.fname || ' ' || trainer.lname AS name FROM trainer_badge JOIN badge ON badge.id = badge_id JOIN trainer ON trainer.id = trainer_id
        WHERE badge.code = 'silver_conf_winner' AND awarded_at LIKE '2036-09-%'`,
      );
      assert.ok(last.body.includes(`• Silver Conference: ${winner?.name ?? '?'} (`), last.body);
      assert.match(last.body, /Under way\n• Ever Grande Conference, until Oct 2\n\nComing up\n• Reborn Conference, from Oct 6/);
    }));
});
