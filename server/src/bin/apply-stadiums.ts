import { open, readFile, realpath } from 'fs/promises';
import { resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { z } from 'zod';
import { closeDatabase, openDatabase, queryAll, runInTransaction, runStatement } from '../infrastructure/database/sqlite';
import { checkDatabaseIntegrity } from '../infrastructure/database/titleHistorySchema';
import { MIN_STADIUM_CAPACITY } from '../generators/stadiums/stadiumPlacement';
import { findRegion, findRegionStadiums, nameKey, stadiumSnapshot } from '../generators/stadiums/stadiumSaveQueries';

const USAGE = 'Usage: npx ts-node src/bin/apply-stadiums.ts --database <save> --draft <draft.json> [--backup <new-backup-path>]\n'
  + 'Without --backup the draft is only validated; with it, the save is backed up and the stadiums are inserted.';
/** Above the largest venue in any save; catches typos such as an extra zero. */
const MAX_CAPACITY = 250_000;

const draftSchema = z.strictObject({
  region: z.string().trim().min(1),
  regionId: z.number().int().positive(),
  stadiumSnapshot: z.string().regex(/^[0-9a-f]{64}$/),
  stadiums: z.array(z.strictObject({
    cityId: z.number().int().positive(),
    name: z.string().trim().min(1).max(200),
    capacity: z.number().int().min(MIN_STADIUM_CAPACITY).max(MAX_CAPACITY),
    reason: z.string().optional(),
  })).min(1),
});
type StadiumDraft = z.infer<typeof draftSchema>;

function readOptions(): { databasePath: string; draftPath: string; backupPath: string | undefined } {
  const { values } = parseArgs({
    options: { database: { type: 'string' }, draft: { type: 'string' }, backup: { type: 'string' } },
    strict: true,
  });
  if (!values.database || !values.draft) throw new Error('--database and --draft are required; there is no default save');
  return {
    databasePath: resolve(values.database),
    draftPath: resolve(values.draft),
    backupPath: values.backup === undefined ? undefined : resolve(values.backup),
  };
}

/** Throws with every problem found, so one run reports the whole draft. */
async function validateDraft(database: sqlite3.Database, draft: StadiumDraft): Promise<void> {
  const problems: string[] = [];
  const region = await findRegion(database, draft.region);
  if (region.id !== draft.regionId) problems.push(`Region id ${draft.regionId} does not match ${region.name} (${region.id})`);
  if (stadiumSnapshot(await findRegionStadiums(database, region.id)) !== draft.stadiumSnapshot) {
    problems.push(`${region.name}'s stadiums changed since the proposal; regenerate it`);
  }
  const cityIds = new Set((await queryAll<{ id: number }>(database, 'SELECT id FROM city WHERE region_id = ?', [region.id]))
    .map((city) => city.id));
  const names = new Set((await queryAll<{ name: string | null }>(database, 'SELECT name FROM stadium'))
    .flatMap((stadium) => (stadium.name ? [nameKey(stadium.name)] : [])));
  for (const stadium of draft.stadiums) {
    if (!cityIds.has(stadium.cityId)) problems.push(`City ${stadium.cityId} (${stadium.name}) is not in ${region.name}`);
    const key = nameKey(stadium.name);
    if (names.has(key)) problems.push(`Stadium name already used: ${stadium.name}`);
    names.add(key);
  }
  if (problems.length > 0) throw new Error(`Draft rejected:\n- ${problems.join('\n- ')}`);
}

async function backUp(database: sqlite3.Database, backupPath: string): Promise<void> {
  await checkDatabaseIntegrity(database);
  const reservation = await open(backupPath, 'wx');
  await reservation.close();
  // SQLite writes a standalone consistent copy, including committed WAL contents.
  await runStatement(database, 'VACUUM INTO ?', [backupPath]);
  const backup = await openDatabase(backupPath, sqlite3.OPEN_READONLY);
  try {
    await checkDatabaseIntegrity(backup);
  } finally {
    await closeDatabase(backup);
  }
}

async function insertStadiums(database: sqlite3.Database, draft: StadiumDraft): Promise<number[]> {
  return runInTransaction(database, async () => {
    await validateDraft(database, draft);
    const ids: number[] = [];
    for (const stadium of draft.stadiums) {
      const statement = await runStatement(database,
        'INSERT INTO stadium (name, type, capacity, city_id) VALUES (?, NULL, ?, ?)',
        [stadium.name.trim(), stadium.capacity, stadium.cityId]);
      ids.push(statement.lastInsertId);
    }
    return ids;
  });
}

async function main(): Promise<void> {
  const options = readOptions();
  const parsed = draftSchema.safeParse(JSON.parse(await readFile(options.draftPath, 'utf8')));
  if (!parsed.success) throw new Error(`Draft rejected:\n${z.prettifyError(parsed.error)}`);
  const draft = parsed.data;
  const databasePath = await realpath(options.databasePath);
  const writing = options.backupPath !== undefined;
  const database = await openDatabase(databasePath, writing ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    await runStatement(database, 'PRAGMA foreign_keys = ON');
    await validateDraft(database, draft);
    if (options.backupPath === undefined) {
      process.stdout.write(`${JSON.stringify({ databasePath, valid: true, applied: false, region: draft.region,
        stadiums: draft.stadiums.length }, null, 2)}\n`);
      return;
    }
    await backUp(database, options.backupPath);
    const ids = await insertStadiums(database, draft);
    process.stdout.write(`${JSON.stringify({ databasePath, applied: true, backupPath: options.backupPath,
      region: draft.region, inserted: ids.length, firstId: ids[0], lastId: ids[ids.length - 1] }, null, 2)}\n`);
  } finally {
    await closeDatabase(database);
  }
}

if (require.main === module) main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`);
  process.exitCode = 1;
});
