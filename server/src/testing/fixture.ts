import { existsSync } from 'fs';
import { resolve } from 'path';

/** Frozen save copy for tests that need world data; made by `npm run test:fixture`. */
export const TEST_SAVE = resolve(__dirname, '../../../database/fixtures/save-copy.sqlite');

/** Skip reason for a test that needs the frozen save, or false when it exists. */
export const needsTestSave = (): string | false =>
  existsSync(TEST_SAVE) ? false : 'no test save; run npm run test:fixture -- --database <save>';
