import assert from 'assert/strict';
import { createHash } from 'crypto';
import { mkdtemp, readFile, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import sqlite3 from 'sqlite3';
import { createDatabaseSchema, populateDefaultTournamentsAndRules } from '../../database/seeds/defaulthelper';
import { findLeagueOverview } from '../../modules/competitions/league/league.repository';
import { findTournamentTemplate, findTournamentEvent } from '../../modules/competitions/tournaments/tournament.repository';
import { findDueMatches, isStageComplete } from '../../modules/simulation/world-simulation/simulation.repository';
import { closeDatabase, openDatabase, queryAll, queryOne, runInTransaction, runStatement } from './sqlite';
import sqliteHelpers = require('./sqlite');
import { inspectTrainerPeakSchema, peakSchemaSnapshot, transitionTrainerPeakSchema } from './trainerPeakSchema';
import { checkDatabaseIntegrity, inspectTitleHistorySchema, requireTitleHistorySchema, transitionTitleHistorySchema } from './titleHistorySchema';

const featureTables = ['title_scope', 'title_reign', 'tour', 'tour_series', 'tour_stop', 'tour_battle', 'tour_reign_draft'];
const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const rows = async (db: sqlite3.Database, table: string): Promise<string[]> =>
  (await queryAll<Record<string, unknown>>(db, `SELECT * FROM ${quote(table)}`)).map((row) => JSON.stringify(row)).sort();
const hash = async (file: string): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
let rejectedCases = 0;

async function rejects(work: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  await assert.rejects(work, pattern);
  rejectedCases += 1;
}

async function copy(source: sqlite3.Database, path: string): Promise<sqlite3.Database> {
  await runStatement(source, 'VACUUM INTO ?', [path]);
  const database = await openDatabase(path);
  await runStatement(database, 'PRAGMA foreign_keys = ON');
  return database;
}

async function verifyRecords(database: sqlite3.Database): Promise<void> {
  const trainers = await queryAll<{ id: number }>(database, 'SELECT id FROM trainer ORDER BY id LIMIT 3');
  const [a, b, c] = trainers.map((trainer) => trainer.id);
  const region = (await queryOne<{ id: number }>(database, 'SELECT id FROM region ORDER BY id LIMIT 1'))!.id;
  const stadium = (await queryOne<{ id: number }>(database, 'SELECT id FROM stadium ORDER BY id LIMIT 1'))!.id;
  const scope = (await runStatement(database, "INSERT INTO title_scope(kind,region_id) VALUES ('champion',?)", [region])).lastInsertId;
  await runStatement(database, "INSERT INTO title_scope(kind) VALUES ('grand_champion')");
  assert.equal((await queryOne<{ history_adopted: number }>(database, 'SELECT history_adopted FROM title_scope WHERE id=?', [scope]))?.history_adopted, 0);
  await rejects(() => runStatement(database, "INSERT INTO title_scope(kind) VALUES ('grand_champion')"), /UNIQUE/);
  await rejects(() => runStatement(database, "INSERT INTO title_scope(kind,region_id) VALUES ('champion',?)", [region]), /UNIQUE/);
  await rejects(() => runStatement(database, "INSERT INTO title_scope(kind,region_id) VALUES ('grand_champion',?)", [region]), /CHECK/);
  await rejects(() => runStatement(database, "INSERT INTO title_scope(kind) VALUES ('elite_four')"), /CHECK/);
  await rejects(() => runStatement(database, "INSERT INTO title_scope(kind,region_id) VALUES ('champion',-1)"), /FOREIGN KEY/);
  await runStatement(database, "INSERT INTO title_reign(scope_id,trainer_id,starts_on,ends_on) VALUES (?,?, '2020-01-01','2022-01-01')", [scope, a]);
  await runStatement(database, "INSERT INTO title_reign(scope_id,trainer_id,starts_on) VALUES (?,?, '2022-01-01')", [scope, b]);
  for (const date of ['2020-02-30', '2020-13-01', 'nonsense']) {
    await rejects(() => runStatement(database, 'INSERT INTO title_reign(scope_id,trainer_id,starts_on) VALUES (?,?,?)', [scope, c, date]), /CHECK/);
  }
  await rejects(() => runStatement(database, "INSERT INTO title_reign(scope_id,trainer_id,starts_on,ends_on) VALUES (?,?, '2020-01-01','2020-01-01')", [scope, c]), /CHECK/);
  const tour = (await runStatement(database,
    `INSERT INTO tour(trainer_a_id,trainer_b_id,host_region_id,purpose,contested_scope_id,starts_on,status,ends_on,winner_id)
     VALUES (?,?,?,'title',?,'2022-01-01','completed','2022-01-10',?)`, [a, b, region, scope, a])).lastInsertId;
  await runStatement(database, 'UPDATE title_reign SET ending_tour_id=? WHERE trainer_id=?', [tour, a]);
  await runStatement(database, 'UPDATE title_reign SET acquisition_tour_id=? WHERE trainer_id=?', [tour, b]);
  await rejects(() => runStatement(database, 'UPDATE tour SET winner_id=? WHERE id=?', [c, tour]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour SET trainer_b_id=trainer_a_id WHERE id=?', [tour]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour SET series_best_of=5 WHERE id=?', [tour]), /CHECK/);
  await rejects(() => runStatement(database, "UPDATE tour SET starts_on='2022-02-30' WHERE id=?", [tour]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour SET winner_id=NULL WHERE id=?', [tour]), /CHECK/);
  await rejects(() => runStatement(database, "UPDATE tour SET relative_strength='clear' WHERE id=?", [tour]), /CHECK/);
  const series = (await runStatement(database, 'INSERT INTO tour_series(tour_id,ordinal,wins_a,wins_b) VALUES (?,1,5,4)', [tour])).lastInsertId;
  await rejects(() => runStatement(database, 'INSERT INTO tour_series(tour_id,ordinal) VALUES (?,1)', [tour]), /UNIQUE/);
  await rejects(() => runStatement(database, 'UPDATE tour_series SET wins_b=5 WHERE id=?', [series]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour_series SET ordinal=1.5 WHERE id=?', [series]), /CHECK/);
  const stop = (await runStatement(database,
    `INSERT INTO tour_stop(tour_id,ordinal,stadium_id,scheduled_on,venue_name,city_name,capacity)
     VALUES (?,1,?,'2022-01-01','Historical venue','Historical city',0)`, [tour, stadium])).lastInsertId;
  await runStatement(database, "INSERT INTO tour_stop(tour_id,ordinal,stadium_id,venue_name,city_name) VALUES (?,2,?,'Unused','City')", [tour, stadium]);
  await rejects(() => runStatement(database, "INSERT INTO tour_stop(tour_id,ordinal,stadium_id,scheduled_on,venue_name,city_name) VALUES (?,3,?,'2022-01-01','Duplicate day','City')", [tour, stadium]), /UNIQUE/);
  const battle = (await runStatement(database,
    'INSERT INTO tour_battle(tour_id,series_id,stop_id,ordinal,daily_slot,winner_id,score_a,score_b) VALUES (?,?,?,1,1,?,6,3)',
    [tour, series, stop, a])).lastInsertId;
  await rejects(() => runStatement(database, 'UPDATE tour_battle SET score_b=NULL WHERE id=?', [battle]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour_battle SET score_b=6 WHERE id=?', [battle]), /CHECK/);
  await rejects(() => runStatement(database, 'UPDATE tour_battle SET daily_slot=3 WHERE id=?', [battle]), /CHECK/);
  await rejects(() => runStatement(database,
    'INSERT INTO tour_battle(tour_id,series_id,stop_id,ordinal,daily_slot,winner_id) VALUES (?,?,?,2,1,?)', [tour, series, stop, b]), /UNIQUE/);
  const otherTour = (await runStatement(database,
    "INSERT INTO tour(trainer_a_id,trainer_b_id,host_region_id,purpose,starts_on) VALUES (?,?,?,'friendly','2023-01-01')", [a, c, region])).lastInsertId;
  await rejects(() => runStatement(database, 'UPDATE tour_battle SET tour_id=? WHERE id=?', [otherTour, battle]), /FOREIGN KEY/);
  await runStatement(database, 'UPDATE tour_battle SET score_a=NULL,score_b=NULL WHERE id=?', [battle]);
  await rejects(() => runStatement(database, 'DELETE FROM stadium WHERE id=?', [stadium]), /FOREIGN KEY/);

  // Missing legacy field table is a fixture dependency, not a production schema repair.
  await runStatement(database, 'CREATE TABLE IF NOT EXISTS field(id INTEGER PRIMARY KEY)');
  const template = (await runStatement(database, "INSERT INTO tournament_template(name) VALUES ('Synthetic Tour Cup')")).lastInsertId;
  const stageTemplate = (await runStatement(database,
    "INSERT INTO stage_template(tournament_template_id,seq,stage_type,fixture_kind) VALUES (?,1,'group','tour')", [template])).lastInsertId;
  const event = (await runStatement(database, 'INSERT INTO tournament_event(template_id) VALUES (?)', [template])).lastInsertId;
  const stage = (await runStatement(database, 'INSERT INTO stage_event(tournament_event_id,stage_template_id) VALUES (?,?)', [event, stageTemplate])).lastInsertId;
  const participantA = (await runStatement(database, 'INSERT INTO tournament_participant(stage_event_id) VALUES (?)', [stage])).lastInsertId;
  const participantB = (await runStatement(database, 'INSERT INTO tournament_participant(stage_event_id) VALUES (?)', [stage])).lastInsertId;
  await runStatement(database, 'INSERT INTO team_member(participant_id,trainer_id) VALUES (?,?),(?,?)', [participantA, a, participantB, b]);
  await rejects(() => runStatement(database, "UPDATE stage_template SET fixture_kind='unknown' WHERE id=?", [stageTemplate]), /CHECK/);
  assert.equal(await isStageComplete(database, stage), false);
  const cupTour = (await runStatement(database,
    `INSERT INTO tour(trainer_a_id,trainer_b_id,host_region_id,purpose,starts_on,parent_stage_event_id,participant_a_id,participant_b_id,group_label)
     VALUES (?,?,?,'cup','2024-01-01',?,?,?,'A')`, [a, b, region, stage, participantA, participantB])).lastInsertId;
  const link = await queryOne(database,
    `SELECT t.id, t.group_label, tm.trainer_id FROM tour t JOIN tournament_participant p ON p.id=t.participant_a_id
     JOIN team_member tm ON tm.participant_id=p.id WHERE t.id=? AND p.stage_event_id=t.parent_stage_event_id`, [cupTour]);
  assert.deepEqual(link, { id: cupTour, group_label: 'A', trainer_id: a });
  assert.equal((await findTournamentEvent(database, String(event)))?.stages[0].fixture_kind, 'tour');
  assert.equal(await isStageComplete(database, stage), false);
  await runStatement(database, "UPDATE tour SET status='completed',winner_id=?,ends_on='2024-01-10' WHERE id=?", [a, cupTour]);
  assert.equal(await isStageComplete(database, stage), true);
  await rejects(() => runStatement(database, 'UPDATE tour SET participant_b_id=NULL WHERE id=?', [cupTour]), /CHECK/);
  await runStatement(database, "INSERT INTO match(stage_event_id,participant_a_id,participant_b_id,scheduled_at) VALUES (?,?,?,'2024-01-01')", [stage, participantA, participantB]);
  assert.equal((await findDueMatches(database, '2025-01-01')).length, 0);
  await runStatement(database, "UPDATE stage_template SET fixture_kind='battle' WHERE id=?", [stageTemplate]);
  assert.equal((await findDueMatches(database, '2025-01-01')).length, 1);
  assert.equal(await isStageComplete(database, stage), false);
  await runStatement(database, 'UPDATE match SET winner_id=? WHERE stage_event_id=?', [participantA, stage]);
  assert.equal(await isStageComplete(database, stage), true);
  await checkDatabaseIntegrity(database);
}

async function main(): Promise<void> {
  assert.equal(process.argv[2], '--database');
  assert.equal(process.argv.length, 4, 'Provide one explicit read-only source database');
  const sourcePath = resolve(process.argv[3]);
  const sourceHash = await hash(sourcePath);
  const directory = await mkdtemp(join(tmpdir(), 'pokemon-title-history-'));
  const source = await openDatabase(sourcePath, sqlite3.OPEN_READONLY);
  const database = await copy(source, join(directory, 'world.sqlite'));
  const connections = [source, database];
  try {
    assert.equal((await inspectTitleHistorySchema(database)).hasTitleHistory, false);
    await rejects(() => requireTitleHistorySchema(database), /needs the title-history/);
    const league = await findLeagueOverview(database);
    await runStatement(database, "INSERT INTO tournament_template(id,name) VALUES (1,'Synthetic legacy conference')");
    await runStatement(database, "INSERT INTO stage_template(id,tournament_template_id,seq,stage_type,best_of) VALUES (1,1,1,'group',6)");
    const template = await findTournamentTemplate(database, '1');
    assert(template?.stages.every((stage) => stage.fixture_kind === 'battle'));
    const oldObjects = await queryAll<{ type: string; name: string; sql: string }>(database,
      "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name");
    const tables = oldObjects.filter((object) => object.type === 'table').map((object) => object.name);
    const originalRows = new Map(await Promise.all(tables.map(async (table) => [table, await rows(database, table)] as const)));
    const backup = await copy(database, join(directory, 'before.sqlite'));
    connections.push(backup);
    const beforeVersion = await queryOne(database, 'PRAGMA user_version');
    assert.equal(await transitionTitleHistorySchema(database, backup), true);
    assert.deepEqual(await queryOne(database, 'PRAGMA user_version'), beforeVersion);
    for (const table of tables) {
      const actual = await queryAll<Record<string, unknown>>(database, `SELECT * FROM ${quote(table)}`);
      if (table === 'stage_template') {
        assert(actual.every((row) => row.fixture_kind === 'battle'));
        actual.forEach((row) => delete row.fixture_kind);
      }
      assert.deepEqual(actual.map((row) => JSON.stringify(row)).sort(), originalRows.get(table), table);
    }
    for (const object of oldObjects.filter((entry) => entry.name !== 'stage_template')) {
      assert.deepEqual(await queryOne(database, 'SELECT type,name,sql FROM sqlite_schema WHERE name=?', [object.name]), object);
    }
    for (const table of featureTables) assert.deepEqual(await rows(database, table), []);
    assert.deepEqual(await findLeagueOverview(database), league);
    assert.deepEqual(await findTournamentTemplate(database, '1'), template);
    const after = await peakSchemaSnapshot(database);
    assert.equal(await transitionTitleHistorySchema(database, backup), false);
    assert.equal(await peakSchemaSnapshot(database), after);
    const reopened = await openDatabase(join(directory, 'world.sqlite'), sqlite3.OPEN_READONLY);
    assert.equal(await peakSchemaSnapshot(reopened), after);
    await closeDatabase(reopened);
    const titlesFirst = await copy(database, join(directory, 'titles-first.sqlite'));
    const titlesFirstBackup = await copy(titlesFirst, join(directory, 'titles-first-before.sqlite'));
    connections.push(titlesFirst, titlesFirstBackup);
    await transitionTrainerPeakSchema(titlesFirst, titlesFirstBackup);
    assert.equal((await inspectTitleHistorySchema(titlesFirst)).hasTitleHistory, true);
    await verifyRecords(database);
    await rejects(() => runInTransaction(database, async () => {
      await runStatement(database, "INSERT INTO title_scope(kind,region_id) VALUES ('elite_four',1)");
      throw new Error('late write failure');
    }), /late write failure/);
    assert.equal((await queryOne<{ total: number }>(database, "SELECT COUNT(*) AS total FROM title_scope WHERE kind='elite_four'"))?.total, 0);

    const peak = await copy(backup, join(directory, 'peak.sqlite'));
    const peakBackup = await copy(peak, join(directory, 'peak-before.sqlite'));
    connections.push(peak, peakBackup);
    await transitionTrainerPeakSchema(peak, peakBackup);
    const peakCopy = await copy(peak, join(directory, 'peak-v2-before.sqlite'));
    connections.push(peakCopy);
    assert.equal(await transitionTitleHistorySchema(peak, peakCopy), true);
    assert.deepEqual(await inspectTrainerPeakSchema(peak), { schemaVersion: 2, hasPeakEstimates: true });
    assert.equal((await inspectTitleHistorySchema(peak)).hasTitleHistory, true);
    const malformed = await copy(backup, join(directory, 'malformed.sqlite'));
    connections.push(malformed);
    await runStatement(malformed, 'CREATE TABLE tour(id INTEGER PRIMARY KEY)');
    const malformedBefore = await peakSchemaSnapshot(malformed);
    await rejects(() => transitionTitleHistorySchema(malformed, backup), /Partial or unexpected/);
    assert.equal(await peakSchemaSnapshot(malformed), malformedBefore);
    const drifted = await copy(backup, join(directory, 'drifted.sqlite'));
    connections.push(drifted);
    await runStatement(drifted, "UPDATE trainer SET fname='Changed in disposable fixture' WHERE id=(SELECT MIN(id) FROM trainer)");
    await rejects(() => transitionTitleHistorySchema(drifted, backup), /Backup does not match/);
    assert.equal((await inspectTitleHistorySchema(drifted)).hasTitleHistory, false);
    const rollback = await copy(backup, join(directory, 'rollback.sqlite'));
    connections.push(rollback);
    const rollbackBackup = await copy(rollback, join(directory, 'rollback-before.sqlite'));
    connections.push(rollbackBackup);
    const rollbackBefore = await peakSchemaSnapshot(rollback);
    const originalRun = sqliteHelpers.runStatement;
    Object.defineProperty(sqliteHelpers, 'runStatement', { value: async (...parameters: Parameters<typeof originalRun>) => {
      if (parameters[0] === rollback && parameters[1].startsWith('CREATE INDEX tour_battle_winner_idx')) {
        throw new Error('injected final DDL failure');
      }
      return originalRun(...parameters);
    } });
    try { await rejects(() => transitionTitleHistorySchema(rollback, rollbackBackup), /injected final DDL failure/); }
    finally { Object.defineProperty(sqliteHelpers, 'runStatement', { value: originalRun }); }
    assert.equal(await peakSchemaSnapshot(rollback), rollbackBefore);

    const fresh = await openDatabase(join(directory, 'fresh.sqlite'), sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE);
    connections.push(fresh);
    const legacyErrors: string[] = [];
    const originalError = console.error;
    const originalLog = console.log;
    console.error = (...messages: unknown[]) => legacyErrors.push(String(messages[0]));
    console.log = () => undefined;
    try { await createDatabaseSchema(fresh); }
    finally { console.error = originalError; console.log = originalLog; }
    assert.equal((await inspectTitleHistorySchema(fresh)).hasTitleHistory, true);
    await populateDefaultTournamentsAndRules(fresh);
    assert((await findTournamentTemplate(fresh, '1'))?.stages.every((stage) => stage.fixture_kind === 'battle'));
    const schemaBlock = (sql: string): string => sql.split('-- BEGIN TITLE HISTORY SCHEMA')[1].split('-- END TITLE HISTORY SCHEMA')[0];
    assert.equal(schemaBlock(await readFile(resolve(__dirname, '../../../../database/schema.sql'), 'utf8')),
      schemaBlock(await readFile(resolve(__dirname, '../../../../database/saves/schema.sql'), 'utf8')));
    assert.equal(await hash(sourcePath), sourceHash);
    assert.notEqual((await stat(sourcePath)).ino, (await stat(join(directory, 'world.sqlite'))).ino);
    console.log(JSON.stringify({ directory, sourcePath, sourceUnchanged: true, preservedTables: tables.length,
      preservedRows: [...originalRows.values()].reduce((sum, records) => sum + records.length, 0), rejectedCases,
      peakVariants: [1, 2], ordinaryReadsPreserved: true, standaloneAndCupRoundTrip: true, repeatNoOp: true,
      freshFeatureSchemaVerified: true, legacyFreshSchemaErrors: legacyErrors }, null, 2));
  } finally { for (const connection of connections.reverse()) await closeDatabase(connection); }
}

if (require.main === module) main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
