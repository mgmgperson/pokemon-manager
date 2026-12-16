import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { queryOne } from '../../../infrastructure/database/sqlite';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { addCityStadium } from './stadium.service';

describe('overlapping saves on the selected save', { skip: needsTestSave() }, () => {
  it('keeps both of two stadiums added at the same moment', async () => {
    await withTestSaveCopy(async (save) => {
      const city = await queryOne<{ id: number; region_id: number }>(
        save,
        'SELECT id, region_id FROM city ORDER BY id LIMIT 1',
      );
      assert.ok(city);
      const add = (name: string) =>
        addCityStadium(save, String(city.id), { region_id: city.region_id, name, capacity: 1000 });
      const results = await Promise.allSettled([add('Overlap Test A'), add('Overlap Test B')]);
      const failures = results.flatMap((result) =>
        result.status === 'rejected' ? [String(result.reason)] : [],
      );
      assert.deepEqual(failures, []);
      const saved = await queryOne<{ count: number }>(
        save,
        "SELECT COUNT(*) AS count FROM stadium WHERE name LIKE 'Overlap Test %'",
      );
      assert.equal(saved?.count, 2);
    });
  });
});
