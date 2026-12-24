import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Fields } from '../reference-data/enums/fields';
import { FIELD_COLUMNS } from './fieldRatingGenerator';

// SQLite accepts a column named twice in an INSERT, so a slip here would silently leave another blank.
it('lists one rating column for every field', () => {
  const fields = Object.values(Fields).filter((field) => typeof field === 'string');
  const columns = fields.map((field) => `${field.toLowerCase().replace(/_/g, '')}_field_rating`);
  assert.deepEqual([...FIELD_COLUMNS].sort(), columns.sort());
});
