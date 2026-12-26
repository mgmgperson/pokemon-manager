import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { generateLoserScore } from './championship-bracket';
import { draftChampionshipsFrom, readChampionshipContext, type DraftEdition } from './championship-draft';
import { ageInMonth, foundersOf } from './championship-roster';

const YEARS = { from: 2005, to: 2009, seed: 'test' };

describe('championship scores', () => {
  it('are closest in upsets and most one-sided between far apart ranks', () => {
    const [best, near, low] = [{ id: 1, rank: 5 }, { id: 2, rank: 8 }, { id: 3, rank: 800 }];
    const average = (winner: typeof best, loser: typeof best): number => {
      const random = seededRandom('scores');
      return Array.from({ length: 5000 }, () => generateLoserScore(winner, loser, random)).reduce((sum, score) => sum + score, 0) / 5000;
    };
    assert.ok(average(low, best) > average(near, best) + 0.1);
    assert.ok(average(near, best) > average(best, low) + 0.2);
  });
});

describe('drafting championships on the test save', { skip: needsTestSave() }, () => {
  let context: Awaited<ReturnType<typeof readChampionshipContext>>;
  let drafted: DraftEdition[];

  /** Everyone who ever held a title. */
  let titled: Set<number | null>;

  before(async () => {
    const save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
    try {
      context = await readChampionshipContext(save);
      drafted = draftChampionshipsFrom(context, YEARS);
      titled = new Set((context.state.history?.history.draft.scopes ?? []).flatMap((scope) => scope.reigns.map((reign) => reign.trainer_id)));
    } finally {
      await closeDatabase(save);
    }
  });

  it('plays 32 different trainers down to the saved winner', () => {
    assert.ok(drafted.length > 0);
    for (const { entrants, rounds, winner_id: winner } of drafted) {
      assert.equal(new Set(entrants.map((entry) => entry.id)).size, 32);
      assert.deepEqual(rounds.map((round) => round.length), [16, 8, 4, 2, 1]);
      assert.equal(entrants[rounds[4][0].winner].id, winner);
    }
  });

  it('enters nobody in a region twice a year or in two championships a month', () => {
    const entries = drafted.flatMap(({ year, month, region_id: region, entrants }) =>
      entrants.flatMap(({ id }) => [`${id}:${year}:region ${region}`, `${id}:${year}:month ${month}`]),
    );
    assert.equal(new Set(entries).size, entries.length);
  });

  it('never brings a past winner back to the same region', () => {
    const returned = drafted.flatMap(({ year, month, region_id: region, entrants, fixed_ids: fixed }) => {
      const past = context.editions.filter((edition) => edition.region_id === region && edition.year * 12 + edition.month < year * 12 + month);
      return entrants.filter(({ id }) => !fixed.includes(id) && past.some((edition) => edition.winner_id === id));
    });
    assert.deepEqual(returned, []);
  });

  it('fills modern brackets mostly with locals, and few visitors who already won something', () => {
    const modern = draftChampionshipsFrom(context, { from: 2030, to: 2031, seed: 'test' });
    const visitors = modern.flatMap(({ year, region_id: region, entrants, fixed_ids: fixed }) =>
      entrants.filter((entry) => entry.region_id !== region && !fixed.includes(entry.id)).map(({ id }) => ({ id, year })),
    );
    const honoured = visitors.filter(({ id, year }) => {
      const since = context.rosters.get(year)?.find((contender) => contender.id === id)?.honouredSince;
      return since && since < String(year);
    });
    assert.ok(visitors.length > 0 && visitors.length < modern.length * 8);
    assert.ok(honoured.length < modern.length);
    const children = modern.flatMap(({ year, month, entrants, fixed_ids: fixed }) =>
      entrants.filter(({ id }) => {
        const birthdate = context.rosters.get(year)?.find((contender) => contender.id === id)?.birthdate;
        return !fixed.includes(id) && birthdate && ageInMonth(birthdate, year, month) < 13;
      }),
    );
    assert.ok(children.length < modern.length / 4);
  });

  it('enters more trainers with every year of growing up', () => {
    const decade = draftChampionshipsFrom(context, { from: 2010, to: 2019, seed: 'test' });
    const ages = decade.flatMap(({ year, month, entrants, fixed_ids: fixed }) =>
      entrants.flatMap(({ id }) => {
        const birthdate = context.rosters.get(year)?.find((contender) => contender.id === id)?.birthdate;
        return fixed.includes(id) || !birthdate ? [] : [ageInMonth(birthdate, year, month)];
      }),
    );
    const counts = [11, 13, 15, 17].map((age) => ages.filter((entry) => entry === age || entry === age + 1).length);
    assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
    assert.ok(counts[0] > 0 && counts[0] * 3 < counts[3]);
  });

  it('lets even regulars miss years', () => {
    const long = draftChampionshipsFrom(context, { from: 2005, to: 2030, region_id: 7, seed: 'test' });
    const entered = Map.groupBy(long.flatMap(({ entrants }) => entrants), ({ id }) => id);
    const most = Math.max(...[...entered.values()].map((entries) => entries.length));
    assert.ok(most > 5 && most < 24, `${most} of 26 years`);
  });

  it('leaves out the founding Elite Four of Alaken, who never need to win there', () => {
    const founders = foundersOf(context.state, 'Alaken');
    assert.ok(founders.length > 0);
    const alaken = draftChampionshipsFrom(context, { from: 2010, to: 2036, region_id: founders[0].region_id, seed: 'test' });
    const entered = new Set(alaken.flatMap(({ entrants, winner_id: winner }) => entrants.filter(({ id }) => id !== winner).map(({ id }) => id)));
    assert.deepEqual(founders.filter(({ trainer_id: id }) => entered.has(id)), []);
  });

  it('keeps sitting champions and Elite Four out of their own region', () => {
    const own = drafted.flatMap(({ region, winner_id: winner, entrants }) =>
      entrants.filter((entry) => entry.id !== winner && entry.reason.includes(`· ${region} `)),
    );
    assert.deepEqual(own, []);
    assert.ok(drafted.some(({ entrants }) => entrants.some((entry) => /(Champion|E4)$/.test(entry.reason))));
  });

  it('leaves out other regions when asked, except a winner from one', () => {
    for (const { entrants, region_id: region, winner_id: winner } of draftChampionshipsFrom(context, { ...YEARS, region_id: 1, outsider_scale: 0 })) {
      assert.ok(entrants.every((entry) => entry.region_id === region || entry.id === winner));
    }
  });

  it('leaves out trainers who never battled', () => {
    const entered = new Set(drafted.flatMap(({ entrants, fixed_ids: fixed }) => entrants.filter(({ id }) => !fixed.includes(id)).map(({ id }) => id)));
    const winners = new Set(context.participation.map((row) => row.trainer_id));
    const never = [...context.homes].filter(([id, { peak }]) => peak === null && !winners.has(id) && !titled.has(id));
    assert.ok(never.length > 0);
    assert.deepEqual(never.filter(([id]) => entered.has(id)), []);
  });

  it('rerolls one edition around the rest of its year', () => {
    const [first, ...rest] = drafted.filter((edition) => edition.year === 2009);
    const others = rest.map((edition) => ({ event_id: edition.event_id, trainer_ids: edition.entrants.map((entry) => entry.id) }));
    const [again, ...more] = draftChampionshipsFrom(context, { from: 2009, to: 2009, seed: 'again', redraw: { event_id: first.event_id, others } });
    assert.equal(more.length, 0);
    assert.notDeepEqual(again.entrants, first.entrants);
    const clashing = rest.filter((edition) => edition.region_id === first.region_id || edition.month === first.month);
    const taken = new Set(clashing.flatMap((edition) => edition.entrants.map((entry) => entry.id)));
    assert.ok(again.entrants.every((entry) => !taken.has(entry.id)));
  });
});
