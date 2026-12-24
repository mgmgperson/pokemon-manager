import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { listTours } from './tour.service';
import { getTourView } from './tour-view.service';

const HILDA_BEATS_DRAYDEN = 5;

describe('viewing tours on the test save', { skip: needsTestSave() }, () => {
  let save: sqlite3.Database;
  before(async () => {
    save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
  });
  after(() => closeDatabase(save));

  it('shows the played stops, whose battles add up to the series scores', async () => {
    const tour = await getTourView(save, HILDA_BEATS_DRAYDEN);
    const [holder] = tour.trainers;
    for (const series of tour.series) {
      const battles = tour.stops.filter((stop) => stop.series_ordinal === series.ordinal).flatMap((stop) => stop.battles);
      const holderWins = battles.filter((battle) => battle.winner_id === holder.id).length;
      assert.deepEqual([holderWins, battles.length - holderWins], [series.wins_a, series.wins_b]);
    }
    assert.equal(tour.stops.at(-1)?.scheduled_on, tour.ends_on);
  });

  it('lists each tour with its series score and can keep only named ones', async () => {
    const page = { page: 1, pageSize: 100 };
    const { tours } = await listTours(save, page);
    const listed = tours.find((tour) => tour.id === HILDA_BEATS_DRAYDEN);
    assert.deepEqual([listed?.series_a, listed?.series_b, listed?.title_kind], [1, 2, 'champion']);
    const finishes = tours.map((tour) => tour.ends_on ?? tour.starts_on);
    assert.deepEqual(finishes, [...finishes].sort((first, second) => second.localeCompare(first)));
    const named = await listTours(save, { ...page, named: true });
    assert.ok(named.tours.every((tour) => tour.nickname));
  });
});
