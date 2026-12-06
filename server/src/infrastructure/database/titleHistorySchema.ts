import { readFileSync } from 'fs';
import { resolve } from 'path';
import sqlite3 from 'sqlite3';
import { inspectCityLocationSchema } from './cityLocationSchema';
import { inspectTrainerPeakSchema, peakSchemaSnapshot } from './trainerPeakSchema';
import { queryAll, queryOne, runInTransaction, runStatement } from './sqlite';

const FIXTURE_COLUMN = "fixture_kind TEXT NOT NULL DEFAULT 'battle' CHECK (fixture_kind IN ('battle','tour'))";
const UPGRADE_MESSAGE = 'This save needs the title-history/tour schema upgrade. Inspect it with '
  + 'npx ts-node src/bin/transition-title-history.ts --database <save-path>; '
  + 'applying requires --apply-schema --backup <new-backup-path>.';

interface SchemaObject { type: string; name: string; sql: string; }
export interface TitleHistorySchemaStatus {
  hasTitleHistory: boolean;
  hasTourReignDrafts: boolean;
  schemaVersion: number;
  hasPeakEstimates: boolean;
}

function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim().replace(/;$/, '');
}

function definitions(blockName = 'TITLE HISTORY'): SchemaObject[] {
  const schema = readFileSync(resolve(__dirname, '../../../../database/schema.sql'), 'utf8');
  const block = schema.split(`-- BEGIN ${blockName} SCHEMA\n`)[1]?.split(`-- END ${blockName} SCHEMA`)[0];
  if (!block) throw new Error('Title-history DDL block missing from database/schema.sql');
  return block.split(';').map((statement) => statement.trim()).filter(Boolean).map((sql) => {
    const match = /^CREATE (TABLE|(?:UNIQUE )?INDEX) (\w+)/.exec(sql);
    if (!match) throw new Error('Unexpected title-history DDL statement');
    return { type: match[1] === 'TABLE' ? 'table' : 'index', name: match[2], sql };
  });
}

export async function hasStageFixtureKind(database: sqlite3.Database): Promise<boolean> {
  const column = (await queryAll<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(
    database, 'PRAGMA table_info(stage_template)')).find((entry) => entry.name === 'fixture_kind');
  if (!column) return false;
  const table = await queryOne<{ sql: string }>(database, "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'stage_template'");
  if (column.type !== 'TEXT' || column.notnull !== 1 || column.dflt_value !== "'battle'" || column.pk !== 0
    || !table || !normalizeSql(table.sql).includes(FIXTURE_COLUMN)) {
    throw new Error('Unexpected stage_template.fixture_kind definition');
  }
  return true;
}

export async function inspectTitleHistorySchema(database: sqlite3.Database): Promise<TitleHistorySchemaStatus> {
  await inspectCityLocationSchema(database);
  const { schemaVersion, hasPeakEstimates } = await inspectTrainerPeakSchema(database);
  const expected = definitions();
  const tableNames = expected.filter((entry) => entry.type === 'table').map((entry) => entry.name);
  const actual = await queryAll<SchemaObject>(database,
    `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND
      (tbl_name IN (${tableNames.map(() => '?').join(',')}) OR name IN (${expected.map(() => '?').join(',')}))`,
    [...tableNames, ...expected.map((entry) => entry.name)]);
  const hasFixtureKind = await hasStageFixtureKind(database);
  const draftDefinition = definitions('TOUR REIGN DRAFT')[0];
  const draftTable = await queryOne<SchemaObject>(database, 'SELECT type,name,sql FROM sqlite_schema WHERE name=?', [draftDefinition.name]);
  if (draftTable && (draftTable.type !== 'table' || normalizeSql(draftTable.sql) !== normalizeSql(draftDefinition.sql))) throw new Error('Unexpected tour_reign_draft schema; inspect before upgrading');
  if (actual.length === 0 && !hasFixtureKind && !draftTable) return { hasTitleHistory: false, hasTourReignDrafts: false, schemaVersion, hasPeakEstimates };
  if (!hasFixtureKind || actual.length !== expected.length || expected.some((definition) => {
    const stored = actual.find((entry) => entry.type === definition.type && entry.name === definition.name);
    return !stored || normalizeSql(stored.sql) !== normalizeSql(definition.sql);
  })) throw new Error('Partial or unexpected title-history schema; inspect this save before upgrading');
  return { hasTitleHistory: true, hasTourReignDrafts: !!draftTable, schemaVersion, hasPeakEstimates };
}

export async function requireTitleHistorySchema(database: sqlite3.Database): Promise<void> {
  if (!(await inspectTitleHistorySchema(database)).hasTitleHistory) throw new Error(UPGRADE_MESSAGE);
}

export async function checkDatabaseIntegrity(database: sqlite3.Database): Promise<void> {
  const integrity = await queryAll<{ integrity_check: string }>(database, 'PRAGMA integrity_check');
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw new Error('Database integrity check failed');
  if ((await queryAll(database, 'PRAGMA foreign_key_check')).length > 0) throw new Error('Database foreign-key check failed');
}

/** Caller supplies a separately verified backup and a connection with foreign keys enabled. */
export async function transitionTitleHistorySchema(
  database: sqlite3.Database,
  verifiedBackup: sqlite3.Database
): Promise<boolean> {
  const enforcement = await queryOne<{ foreign_keys: number }>(database, 'PRAGMA foreign_keys');
  if (enforcement?.foreign_keys !== 1) throw new Error('Enable foreign keys before the title-history transition');
  return runInTransaction(database, async () => {
    const before = await inspectTitleHistorySchema(database);
    if (before.hasTitleHistory && before.hasTourReignDrafts) return false;
    await checkDatabaseIntegrity(database);
    await checkDatabaseIntegrity(verifiedBackup);
    if (await peakSchemaSnapshot(database) !== await peakSchemaSnapshot(verifiedBackup)) {
      throw new Error('Backup does not match the save schema and records; nothing was upgraded');
    }
    if (!before.hasTitleHistory) {
      await runStatement(database, `ALTER TABLE stage_template ADD COLUMN ${FIXTURE_COLUMN}`);
      for (const definition of definitions()) await runStatement(database, definition.sql);
    }
    for (const definition of definitions('TOUR REIGN DRAFT')) await runStatement(database, definition.sql);
    await requireTitleHistorySchema(database);
    await checkDatabaseIntegrity(database);
    return true;
  });
}
