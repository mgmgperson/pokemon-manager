import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { findTournamentEvents, findTournamentMatches } from '../tournaments/tournament.repository';
import { draftChampionships, type DraftEdition } from './championship-draft';
import { trainerChampionships } from './championship-record';
import { saveChampionships } from './championship-save';

const body = (drafted: readonly DraftEdition[]) => ({
  editions: drafted.map(({ event_id, entrants, rounds }) => ({ event_id, trainer_ids: entrants.map((entry) => entry.id), rounds })),
});
const count = async (save: sqlite3.Database, table: string): Promise<number> =>
  (await queryOne<{ n: number }>(save, `SELECT count(*) AS n FROM ${table}`))?.n ?? 0;
const winners = (save: sqlite3.Database) =>
  queryAll(save, "SELECT award.* FROM trainer_badge award JOIN badge ON badge.id=award.badge_id WHERE substr(code,-7)='_winner' ORDER BY award.id");

describe('saving championships on a copy of the test save', { skip: needsTestSave() }, () => {
  it('stores each bracket with its scores and badges, and replaces it when saved again', () =>
    withTestSaveCopy(async (save) => {
      const before = await winners(save);
      for (const seed of ['one', 'two']) {
        const drafted = await draftChampionships(save, { from: 2008, to: 2009, seed });
        assert.equal(drafted.every((edition) => edition.saved), seed === 'two');
        assert.equal((await saveChampionships(save, body(drafted))).saved, drafted.length);
        assert.equal(await count(save, 'stage_event'), drafted.length * 5);
        assert.equal(await count(save, 'team_member'), drafted.length * 32);
        assert.equal(await count(save, 'match'), drafted.length * 31);
        assert.equal(await count(save, 'trainer_badge'), before.length + drafted.length * 31);
        const [final] = drafted[0].rounds[4];
        const row = await queryOne<{ winner: number; low: number; high: number }>(
          save,
          `SELECT member.trainer_id AS winner, min(score_a,score_b) AS low, max(score_a,score_b) AS high
          FROM match JOIN stage_event stage ON stage.id=match.stage_event_id
            JOIN stage_template template ON template.id=stage.stage_template_id AND template.participants=2
            JOIN team_member member ON member.participant_id=match.winner_id
          WHERE stage.tournament_event_id=?`,
          [drafted[0].event_id],
        );
        assert.deepEqual({ ...row }, { winner: drafted[0].winner_id, low: final.loser_score, high: 6 });
      }
      assert.deepEqual(await winners(save), before);
      assert.deepEqual(await queryAll(save, 'PRAGMA foreign_key_check'), []);
      const events = await queryAll<{ table: string }>(save, 'PRAGMA foreign_key_list(event_instance)');
      assert.ok(events.some((key) => key.table === 'match'));
    }));

  it('reads a saved bracket back in order, with its winner and runner-up', () =>
    withTestSaveCopy(async (save) => {
      const drafted = await draftChampionships(save, { from: 2009, to: 2009, seed: 'page' });
      await saveChampionships(save, body(drafted));
      const [edition] = drafted;
      const matches = await findTournamentMatches(save, String(edition.event_id));
      const rounds = [32, 16, 8, 4, 2].map((left) => matches.filter(({ stage }) => stage.participants === left));
      assert.deepEqual(rounds.map((round) => round.length), [16, 8, 4, 2, 1]);
      for (const [index, round] of rounds.slice(1).entries()) {
        const through = rounds[index].map((match) => match.winner_id);
        assert.deepEqual(round.flatMap((match) => [match.participant_a.id, match.participant_b.id]), through);
      }
      const [final] = rounds[4];
      const sides = [final.participant_a, final.participant_b];
      const finalist = sides.find((side) => side.id !== final.winner_id)?.trainer.id;
      const tournament = await queryOne<{ id: number }>(save, 'SELECT template_id AS id FROM tournament_event WHERE id=?', [edition.event_id]);
      const listed = (await findTournamentEvents(save, String(tournament?.id))).filter(({ id }) => id === edition.event_id);
      assert.deepEqual(listed.map(({ winner, finalist: second }) => [winner?.id, second?.id]), [[edition.winner_id, finalist]]);
    }));

  it('tells how each trainer got on, down to the match that ended their run', () =>
    withTestSaveCopy(async (save) => {
      const drafted = await draftChampionships(save, { from: 2009, to: 2009, seed: 'record' });
      await saveChampionships(save, body(drafted));
      const [{ event_id: eventId, entrants, rounds }] = drafted;
      const runOf = async (place: number) => (await trainerChampionships(save, entrants[place].id)).find((entry) => entry.event_id === eventId);
      const [final] = rounds[4];
      const beaten = final.winner === final.a ? final.b : final.a;
      const [champion, finalist] = [await runOf(final.winner), await runOf(beaten)];
      assert.match(champion?.badge_code ?? '', /_winner$/);
      assert.match(finalist?.badge_code ?? '', /_finalist$/);
      assert.deepEqual(champion?.last_match, {
        opponent_id: entrants[beaten].id, opponent_name: entrants[beaten].name, won: true, score: 6, opponent_score: final.loser_score,
      });
      assert.deepEqual(finalist?.last_match, {
        opponent_id: entrants[final.winner].id, opponent_name: entrants[final.winner].name, won: false, score: final.loser_score, opponent_score: 6,
      });
    }));

  it('refuses a trainer entered twice in a month and saves nothing', () =>
    withTestSaveCopy(async (save) => {
      const drafted = await draftChampionships(save, { from: 2009, to: 2009, seed: 'clash' });
      const [first, second] = drafted.flatMap((edition) => {
        const other = drafted.find((entry) => entry.month === edition.month && entry.event_id !== edition.event_id);
        return other ? [edition, other] : [];
      });
      const guest = second.entrants.findIndex((entry) => !second.fixed_ids.includes(entry.id));
      const repeated = first.entrants.find((entry) => !first.fixed_ids.includes(entry.id));
      assert.ok(repeated);
      second.entrants[guest] = repeated;
      await assert.rejects(saveChampionships(save, body(drafted)), /cannot be in/);
      assert.equal(await count(save, 'match'), 0);
    }));
});
