import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';
import { trainerChampionships } from '../../competitions/championships/championship-record';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { saveDiceSeed } from '../day/day.repository';
import { advanceDays } from '../day/day.service';
import { championshipsFrom, seasonOf } from './championship-calendar';
import { drawGroups, drawKnockout, groupPairings, pairQualifying, qualifiersOf, type PlayedMatch } from './championship-rounds';
import { chooseSeason } from './championship-signups';
import { addChampionship, addEntrants, addStage, findChampionshipWinners, findEntrants, findStages, findTitleHolders } from './championship.repository';

const entrants = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, seed: index + 1 }));
/** The better seed wins, unless told otherwise. */
const play = ([a, b]: readonly [number, number], upset = false): PlayedMatch => {
  const winner = upset ? Math.max(a, b) : Math.min(a, b);
  return { participant_a_id: a, participant_b_id: b, winner_id: winner, score_a: winner === a ? 3 : 1, score_b: winner === b ? 3 : 1 };
};

describe('championship calendar', () => {
  it('starts on the right Monday of the season', () => {
    assert.deepEqual(seasonOf('2036-10-31'), { from: '2035-11-01', to: '2036-10-31' });
    assert.deepEqual(championshipsFrom('2036-08-02', 'Johto'), [{ start_date: '2036-09-08', end_date: '2036-09-25' }]);
    assert.deepEqual(championshipsFrom('2036-11-01', 'Unova').map(({ start_date: start }) => start), ['2036-12-15', '2037-06-01']);
  });
});

describe('championship rounds', () => {
  it('pairs qualifying by record without rematches and keeps the best records', () => {
    const field = entrants(301);
    const random = seededRandom('qualifying');
    const matches: PlayedMatch[] = [];
    for (let round = 0; round < 5; round += 1) {
      const pairings = pairQualifying(field, matches, round, random);
      assert.equal(pairings.length, 150);
      matches.push(...pairings.map((pairing) => play(pairing)));
    }
    assert.equal(new Set(matches.map(({ participant_a_id: a, participant_b_id: b }) => `${Math.min(a, b)}-${Math.max(a, b)}`)).size, matches.length);
    const through = new Set(qualifiersOf(field, matches, 5).map(({ id }) => id));
    assert.equal(through.size, 256);
    assert.ok(field.slice(0, 100).every(({ id }) => through.has(id)));
  });

  it('sends two from each group into a bracket where nobody meets their group again at once', () => {
    const field = entrants(256);
    const groups = drawGroups(field);
    const matches = groupPairings(groups).flatMap((round, day) => round.map((pairing, index) => play(pairing, (index + day) % 5 === 0)));
    assert.equal(matches.length, 384);
    const groupOf = new Map(groups.flatMap((group, index) => group.map(({ id }) => [id, index])));
    const bracket = drawKnockout(field, matches);
    assert.equal(new Set(bracket.map(({ id }) => id)).size, 128);
    assert.deepEqual([bracket[0].seed, bracket[1].seed, bracket[64].seed], [1, 128, 2]);
    for (let place = 0; place < 128; place += 2)
      assert.notEqual(groupOf.get(bracket[place].id), groupOf.get(bracket[place + 1].id));
  });

  it('breaks qualifying ties by how much the opponents won, before seeds', () => {
    // 257 trainers are unbeaten after two rounds, and only the best seed's opponent lost again.
    const field = entrants(514);
    const matches = [...field.slice(0, 257).map(({ id }) => play([id, id + 257])), play([258, 259], true)];
    const through = new Set(qualifiersOf(field, matches, 2).map(({ id }) => id));
    assert.deepEqual(field.slice(0, 257).filter(({ id }) => !through.has(id)).map(({ id }) => id), [1]);
  });

  it('ranks level group records by knockouts for and against', () => {
    const field = entrants(256);
    const groups = drawGroups(field);
    const matches = groupPairings(groups).flat().map((pairing) => play(pairing));
    // Three of the first group end on one win; the third seed won theirs 3-0.
    const [, second, third, fourth] = groups[0].map(({ id }) => id);
    const between = (match: PlayedMatch, a: number, b: number): boolean => [a, b].every((id) => [match.participant_a_id, match.participant_b_id].includes(id));
    const changed = matches.map((match): PlayedMatch => {
      const { participant_a_id: a } = match;
      if (between(match, second, third)) return { ...match, winner_id: third, score_a: a === third ? 3 : 0, score_b: a === third ? 0 : 3 };
      if (between(match, third, fourth)) return { ...match, winner_id: fourth, score_a: a === fourth ? 3 : 2, score_b: a === fourth ? 2 : 3 };
      return match;
    });
    const through = new Set(drawKnockout(field, changed).map(({ id }) => id));
    assert.ok(through.has(third) && !through.has(second));
  });
});

describe('choosing championships', () => {
  it('never signs anyone up twice for a region, for two that overlap, or where they may not enter', () => {
    const championships = [
      { id: 1, region_id: 1, start_date: '2037-01-12', end_date: '2037-01-29' },
      { id: 2, region_id: 2, start_date: '2037-01-19', end_date: '2037-02-05' },
      { id: 3, region_id: 1, start_date: '2037-07-13', end_date: '2037-07-30' },
    ];
    const hopefuls = Array.from({ length: 1500 }, (_, index) => ({
      id: index + 1,
      region_id: 1 + (index % 3),
      birthdate: '2017-01-01',
      overall: 66,
      honoured: false,
      seated: false,
      closed: new Set(index % 10 === 0 ? [1] : []),
    }));
    const signups = chooseSeason({ championships, hopefuls, places: 256, diceFor: ({ id }) => seededRandom(`choices ${id}`) });
    const [first, overlapping, second] = championships.map(({ id }) => new Set((signups.get(id) ?? []).map((hopeful) => hopeful.id)));
    assert.ok(first.size > 100 && overlapping.size > 100 && second.size > 100);
    assert.equal([...first].filter((id) => overlapping.has(id) || second.has(id)).length, 0);
    assert.equal([...first, ...second].filter((id) => (id - 1) % 10 === 0).length, 0);
  });
});

interface StageRow {
  type: string;
  participants: number | null;
  matches: number;
  status: string;
}

const stagesOf = (save: sqlite3.Database, eventId: number) =>
  queryAll<StageRow>(
    save,
    `SELECT template.stage_type AS type, template.participants, stage.status, COUNT(match.id) AS matches FROM stage_event stage
      JOIN stage_template template ON template.id=stage.stage_template_id JOIN match ON match.stage_event_id=stage.id
    WHERE stage.tournament_event_id=? AND match.winner_id IS NOT NULL GROUP BY stage.id ORDER BY template.seq`,
    [eventId],
  );

describe('a championship on the test save', { skip: needsTestSave() }, () => {
  it('gives Archenland its championship once, like the others', () =>
    withTestSaveCopy(async (save) => {
      await advanceDays(save, { days: 2 });
      const [reborn, ...extra] = await queryAll<Record<string, unknown>>(
        save,
        `SELECT template.name, event.start_date, (SELECT group_concat(code) FROM badge WHERE tournament_template_id=template.id) AS badges,
          (SELECT COUNT(*) FROM stage_template WHERE tournament_template_id=template.id) AS stages
        FROM tournament_template template JOIN region ON region.id=template.region_id JOIN tournament_event event ON event.template_id=template.id
        WHERE region.name='Archenland'`,
      );
      assert.equal(extra.length, 0);
      const badges = ['participant', 'top32', 'top16', 'top8', 'top4', 'finalist', 'winner'].map((place) => `reborn_conf_${place}`);
      assert.deepEqual(reborn, { name: 'Reborn Conference', start_date: '2036-10-06', badges: badges.join(), stages: 9 });
    }));

  it('runs from sign-ups to one winner, with nobody who may not enter', () =>
    withTestSaveCopy(async (save) => {
      const barred = new Set(
        [...(await findTitleHolders(save)), ...(await findChampionshipWinners(save))]
          .filter(({ region_id: region }) => region === 2)
          .map(({ trainer_id: id }) => id),
      );
      await runStatement(save, `UPDATE game_state SET "current_date"='2036-09-01'`);
      await saveDiceSeed(save, 1, 7);
      await advanceDays(save, { days: 25 });
      const [silver, ...others] = await queryAll<{ id: number; status: string; label: string }>(
        save,
        `SELECT id, status, edition_label AS label FROM tournament_event WHERE start_date>='2036-09-01' ORDER BY start_date`,
      );
      assert.deepEqual([silver.label, silver.status], ['2036-09 Silver Conference', 'completed']);
      assert.deepEqual(others.map(({ status }) => status), ['ongoing', 'scheduled', 'scheduled']);

      const stages = await stagesOf(save, silver.id);
      assert.deepEqual(stages.slice(1).map(({ matches }) => matches), [384, 64, 32, 16, 8, 4, 2, 1]);
      assert.ok(stages.every(({ status }) => status === 'complete'));
      const [qualifying, groups] = await findStages(save, silver.id);
      const field = await findEntrants(save, qualifying.id);
      assert.ok(field.length > 380 && field.length < 650, `${field.length} signed up`);
      assert.equal(new Set(field.map(({ trainer_id: id }) => id)).size, field.length);
      assert.deepEqual(field.filter(({ trainer_id: id }) => barred.has(id)), []);

      const awards = await queryAll<{ trainer_id: number; code: string; awarded_at: string }>(
        save,
        'SELECT trainer_id, code, awarded_at FROM trainer_badge JOIN badge ON badge.id=badge_id WHERE source_event_id=? ORDER BY trainer_badge.id',
        [silver.id],
      );
      const places = ['top32', 'top16', 'top8', 'top4', 'finalist', 'winner'].map((place) => awards.filter(({ code }) => code === `silver_conf_${place}`));
      assert.deepEqual(places.map((award) => award.length), [16, 8, 4, 2, 1, 1]);
      const days = places.map((award) => [...new Set(award.map(({ awarded_at: day }) => day.slice(-2)))].join());
      assert.deepEqual(days, ['18', '19', '21', '23', '25', '25']);
      const [record] = await trainerChampionships(save, places[5][0].trainer_id);
      assert.deepEqual([record.event_id, record.badge_code, record.last_match?.won], [silver.id, 'silver_conf_winner', true]);
      assert.equal(record.last_match?.opponent_id, places[4][0].trainer_id);

      // A second one the same season turns away everyone who got through qualifying in the first.
      const again = await addChampionship(save, { template_id: 2, label: 'Again', start_date: '2036-09-27', end_date: '2036-10-14' });
      const signups = await addStage(save, again, { type: 'swiss', participants: null, status: 'pending' });
      await addEntrants(save, signups, field.map(({ trainer_id: id }) => ({ trainer_id: id, seed: null })));
      await advanceDays(save, { days: 1 });
      const through = new Set((await findEntrants(save, groups.id)).map(({ trainer_id: id }) => id));
      const returning = (await findEntrants(save, signups)).map(({ trainer_id: id }) => id);
      assert.equal(returning.length, field.length - through.size);
      assert.ok(!returning.some((id) => through.has(id)));
    }));

  it('leaves the save unchanged when a championship cannot open', () =>
    withTestSaveCopy(async (save) => {
      await runStatement(save, `UPDATE game_state SET "current_date"='2036-09-06'`);
      await advanceDays(save, { days: 1 });
      const snapshot = () =>
        Promise.all(['game_state', 'tournament_event', 'stage_event', 'match', 'team_member'].map((table) => queryAll(save, `SELECT * FROM ${table}`)));
      await runStatement(save, 'DELETE FROM team_member WHERE id % 3 > 0');
      const before = await snapshot();
      await assert.rejects(advanceDays(save, { days: 1 }), /Silver Conference has \d+ sign-ups and needs 256/);
      assert.deepEqual(await snapshot(), before);
    }));
});
