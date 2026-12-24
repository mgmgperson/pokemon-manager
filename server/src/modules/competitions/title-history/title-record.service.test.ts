import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { getRegionTitleRecord, getTrainerTitleRecord } from './title-record.service';

const [DRAYDEN, HILDA, HILDA_BEATS_DRAYDEN, UNOVA] = [12, 33, 5, 5];

describe('title records on the test save', { skip: needsTestSave() }, () => {
  let save: sqlite3.Database;
  before(async () => {
    save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
  });
  after(() => closeDatabase(save));

  it('shows one tour from each side', async () => {
    const [beaten, winner] = await Promise.all([DRAYDEN, HILDA].map((id) => getTrainerTitleRecord(save, id)));
    const tourOf = (record: typeof beaten) => record.tours.find((tour) => tour.id === HILDA_BEATS_DRAYDEN);
    const [lost, won] = [tourOf(beaten), tourOf(winner)];
    assert.deepEqual([lost?.won, lost?.defending, lost?.opponent_id], [false, true, HILDA]);
    assert.deepEqual([won?.won, won?.defending, won?.opponent_id], [true, false, DRAYDEN]);
    assert.deepEqual(won?.series, lost?.series.map(([own, other]) => [other, own]));
    assert.equal(beaten.wins + beaten.losses, beaten.tours.length);
  });

  it('lists a region\'s reigns newest first, with one current Champion', async () => {
    const { reigns } = await getRegionTitleRecord(save, UNOVA);
    const current = reigns.filter((reign) => reign.kind === 'champion' && reign.current);
    assert.deepEqual(current.map((reign) => reign.trainer_id), [HILDA]);
    const years = reigns.map((reign) => reign.starts_year ?? 0);
    assert.deepEqual(years, years.toSorted((a, b) => b - a));
  });
});
