import { describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { fillTourBatch } from './tour-batch-fill';

const KANTO = 1;
const SINNOH = 4;
const CASES = [
  { name: 'Kanto 2030', year: 2030, region_id: KANTO },
  { name: 'Sinnoh 2030', year: 2030, region_id: SINNOH },
  { name: 'Grand Champion 2030', year: 2030, region_id: null },
];

describe('batch fill on the test save', { skip: needsTestSave() }, () => {
  for (const entry of CASES) {
    it(entry.name, async (t) => {
      const save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
      try {
        t.assert.snapshot(await fillTourBatch(save, { year: entry.year, region_id: entry.region_id }));
      } finally {
        await closeDatabase(save);
      }
    });
  }
});
