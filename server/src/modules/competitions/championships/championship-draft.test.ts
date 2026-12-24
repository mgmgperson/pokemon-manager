import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { draftChampionshipsFrom, readChampionshipContext, type DraftEdition } from './championship-draft';

const YEARS = { from: 2005, to: 2009, seed: 'test' };

describe('drafting championships on the test save', { skip: needsTestSave() }, () => {
  let context: Awaited<ReturnType<typeof readChampionshipContext>>;
  let drafted: DraftEdition[];

  before(async () => {
    const save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
    try {
      context = await readChampionshipContext(save);
      drafted = draftChampionshipsFrom(context, YEARS);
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
