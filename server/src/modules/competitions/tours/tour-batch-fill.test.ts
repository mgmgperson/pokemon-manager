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
  { name: 'Kanto 2030 without recent conference winners', year: 2030, region_id: KANTO, recent_winners: false },
  { name: 'Grand Champion 2030', year: 2030, region_id: null },
];

describe('batch fill on the test save', { skip: needsTestSave() }, () => {
  for (const { name, ...input } of CASES) {
    it(name, async (t) => {
      const save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
      try {
        t.assert.snapshot(await fillTourBatch(save, input));
      } finally {
        await closeDatabase(save);
      }
    });
  }
});
