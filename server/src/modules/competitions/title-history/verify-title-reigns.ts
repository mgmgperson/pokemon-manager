import { contentDigest } from '../../../infrastructure/database/save-connection';
import assert from 'assert/strict';
import { createHash, randomUUID } from 'crypto';
import { mkdtemp, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import sqlite3 from 'sqlite3';
import express from 'express';
import {
  closeDatabase,
  openDatabase,
  queryAll,
  queryOne,
  runInTransaction,
  runStatement,
} from '../../../infrastructure/database/sqlite';
import {
  transitionTitleHistorySchema,
  checkDatabaseIntegrity,
} from '../../../infrastructure/database/titleHistorySchema';
import {
  peakSchemaSnapshot,
  transitionTrainerPeakSchema,
} from '../../../infrastructure/database/trainerPeakSchema';
import { populateDefaultTrainers } from '../../../database/seeds/defaulthelper';
import { findLeagueOverview } from '../league/league.repository';
import { readTitleState } from './title-history.repository';
import {
  applyTitleDraft,
  getTitleOverview,
  getTitleScope,
  refreshAdoptedTitles,
  reviewTitleDraft,
} from './title-history.service';
import { importTitleSource, parseTitleSource } from './title-history.import';
import { createTitleHistoryRouter } from './title-history.routes';
import { updateSimulationClock } from '../../simulation/world-simulation/simulation.repository';
import { advanceSimulation } from '../../simulation/world-simulation/simulation.service';
import type { TitleReview } from './title-history.types';
import type { ReignDraft, ScopeDraft, TitleDraft } from './title-history.validation';

let rejectionCases = 0;
async function rejects(work: () => Promise<unknown>, message: RegExp): Promise<void> {
  await assert.rejects(work, message);
  rejectionCases += 1;
}
async function hashFile(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}
async function copy(source: sqlite3.Database, file: string): Promise<sqlite3.Database> {
  await runStatement(source, 'VACUUM INTO ?', [file]);
  const database = await openDatabase(file);
  await runStatement(database, 'PRAGMA foreign_keys=ON');
  return database;
}
async function preservedTables(database: sqlite3.Database): Promise<Map<string, string>> {
  const excluded = new Set([
    'title_scope',
    'title_reign',
    'tour',
    'tour_series',
    'tour_stop',
    'tour_battle',
    'tour_reign_draft',
    'champion',
    'elite_four',
    'grand_champion',
    'game_state',
    'sqlite_sequence',
  ]);
  const tables = await queryAll<{ name: string }>(
    database,
    "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
  );
  const fingerprints = new Map<string, string>();
  for (const table of tables.filter((table) => !excluded.has(table.name))) {
    const rows = await queryAll(database, `SELECT * FROM "${table.name.replace(/"/g, '""')}"`);
    fingerprints.set(table.name, contentDigest(rows.map((row) => JSON.stringify(row)).sort()));
  }
  return fingerprints;
}
const apply = (
  database: sqlite3.Database,
  review: TitleReview,
): ReturnType<typeof applyTitleDraft> => {
  assert.equal(review.canApply, true, JSON.stringify(review.issues));
  assert(review.token);
  return applyTitleDraft(database, {
    draft: review.draft,
    nonce: review.nonce,
    token: review.token,
    confirm: true,
  });
};

async function verifyHttp(database: sqlite3.Database, legacy: sqlite3.Database): Promise<string> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    '/title-history',
    createTitleHistoryRouter(() => database),
  );
  app.use(
    '/legacy',
    createTitleHistoryRouter(() => legacy),
  );
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      if (server.listening) resolve();
      else server.once('listening', () => resolve());
    });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const overview = await fetch(`${base}/title-history?page=1&pageSize=2`);
    assert.equal(overview.status, 200);
    assert.equal(
      ((await overview.json()) as { data: { scopes: unknown[] } }).data.scopes.length,
      2,
    );
    const old = await fetch(`${base}/legacy`);
    assert.equal(
      ((await old.json()) as { data: { schemaReady: boolean } }).data.schemaReady,
      false,
    );
    for (const path of [
      '/title-history?page=abc',
      '/title-history?page=0',
      '/title-history?page=10abc',
      '/title-history?pageSize=101',
      '/title-history/scope?kind=champion',
      '/title-history/scope?kind=grand_champion&regionId=1',
    ]) {
      assert.equal((await fetch(`${base}${path}`)).status, 400);
      rejectionCases += 1;
    }
    const draft = await getTitleScope(database, { kind: 'champion', region_id: 2 });
    const post = (path: string, body: unknown): Promise<Response> =>
      fetch(`${base}/title-history/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const reviewResponse = await post('review', {
      version: 1,
      saveKey: draft.saveKey,
      snapshot: draft.snapshot,
      scopes: [draft.scope],
    });
    assert.equal(reviewResponse.status, 200);
    const review = ((await reviewResponse.json()) as { data: TitleReview }).data;
    assert.equal(
      (
        await post('apply', {
          draft: review.draft,
          nonce: review.nonce,
          token: review.token,
          confirm: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post('apply', {
          draft: review.draft,
          nonce: review.nonce,
          token: review.token,
          confirm: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await post('apply', {
          draft: review.draft,
          nonce: review.nonce,
          token: review.token,
          confirm: true,
        })
      ).status,
      409,
    );
    return 'passed: pagination, strict inputs, legacy reads, review, confirmed apply and replay rejection';
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM')
      return 'not executed: sandbox refused a local listener';
    throw error;
  } finally {
    if (server.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
  }
}

async function main(): Promise<void> {
  assert.equal(process.argv[2], '--database');
  assert.equal(process.argv.length, 4);
  const sourcePath = resolve(process.argv[3]),
    sourceHash = await hashFile(sourcePath);
  const directory = await mkdtemp(join(tmpdir(), 'pokemon-title-reigns-'));
  const source = await openDatabase(sourcePath, sqlite3.OPEN_READONLY);
  const database = await copy(source, join(directory, 'world.sqlite'));
  const connections = [source, database];
  try {
    const unchanged = await preservedTables(database);
    const legacyState = await readTitleState(database);
    const legacyScope = (await getTitleScope(database, { kind: 'champion', region_id: 1 })).scope;
    assert.deepEqual(legacyScope.reigns, []);
    const draftFor = async (scopes: ScopeDraft[]): Promise<TitleDraft> => {
      const state = await readTitleState(database);
      return { version: 1, saveKey: state.saveKey, snapshot: state.snapshot, scopes };
    };
    const legacyReview = await reviewTitleDraft(database, await draftFor([legacyScope]));
    assert.equal(legacyReview.canApply, false);
    assert.equal(legacyReview.token, null);
    assert.equal(
      ((await getTitleOverview(database, 1, 5)) as { scopes: unknown[] }).scopes.length,
      5,
    );
    assert.equal(await transitionTitleHistorySchema(database, source), true);
    assert.notEqual((await readTitleState(database)).snapshot, legacyState.snapshot);
    const people = await queryAll<{ id: number; fname: string; lname: string }>(
      database,
      "SELECT id,fname,lname FROM trainer WHERE birthdate <= '1990-01-01' ORDER BY id LIMIT 6",
    );
    assert.equal(people.length, 6);
    const [a, b, c, d, e, f] = people.map((person) => person.id);
    const name = (id: number): string => {
      const person = people.find((person) => person.id === id)!;
      return `${person.fname} ${person.lname}`.trim();
    };
    const reign = (
      id: number,
      starts_on = '2020-01-01',
      ends_on: string | null = null,
    ): ReignDraft => ({
      key: randomUUID(),
      id: null,
      trainer_id: id,
      trainer_name: name(id),
      starts_on,
      ends_on,
      source_ref: 'Synthetic authored appointment',
      notes: null,
    });
    const scope = (
      kind: ScopeDraft['kind'],
      region_id: number | null,
      reigns: ReignDraft[],
      adopt = false,
    ): ScopeDraft => ({
      kind,
      region_id,
      region_name:
        region_id === null
          ? 'Global'
          : legacyState.regions.find((region) => region.id === region_id)!.name,
      adopt,
      reigns,
    });
    await runStatement(database, 'DELETE FROM champion WHERE region_id IN (1,2)');
    await runStatement(database, 'DELETE FROM elite_four WHERE region_id IN (1,2)');
    await runStatement(database, 'INSERT INTO champion(trainer_id,region_id) VALUES (?,1)', [a]);
    for (const trainer of [b, c, d, e])
      await runStatement(database, 'INSERT INTO elite_four(trainer_id,region_id) VALUES (?,1)', [
        trainer,
      ]);
    const championsBefore = await queryAll(
      database,
      'SELECT * FROM champion WHERE region_id<>1 ORDER BY id',
    );
    const legacyLeague = await findLeagueOverview(database);
    const historyOnly = await reviewTitleDraft(
      database,
      await draftFor([scope('champion', 1, [reign(b)])]),
    );
    assert.equal(historyOnly.projections.length, 0);
    await apply(database, historyOnly);
    assert.deepEqual(await findLeagueOverview(database), legacyLeague);
    await rejects(() => apply(database, historyOnly), /already applied/);
    const savedChampion = (await getTitleScope(database, { kind: 'champion', region_id: 1 })).scope;
    const conflict = await reviewTitleDraft(
      database,
      await draftFor([{ ...savedChampion, adopt: true }]),
    );
    assert(conflict.issues.some((issue) => issue.message.includes('Current Champion/E4')));

    const promoted: ScopeDraft = {
      ...savedChampion,
      adopt: true,
      reigns: [
        { ...savedChampion.reigns[0], trainer_id: a, trainer_name: name(a), ends_on: '2030-01-01' },
        reign(b, '2030-01-01'),
      ],
    };
    const elite = scope(
      'elite_four',
      1,
      [
        reign(b, '2020-01-01', '2030-01-01'),
        ...[c, d, e].map((id) => reign(id)),
        reign(f, '2030-01-01'),
      ],
      true,
    );
    const retainedIds = await queryAll(
      database,
      'SELECT * FROM elite_four WHERE region_id=1 AND trainer_id IN (?,?,?) ORDER BY id',
      [c, d, e],
    );
    const promotion = await reviewTitleDraft(database, await draftFor([promoted, elite]));
    assert.equal(promotion.projections.length, 2);
    await apply(database, promotion);
    assert.deepEqual(
      await queryAll(
        database,
        'SELECT * FROM elite_four WHERE region_id=1 AND trainer_id IN (?,?,?) ORDER BY id',
        [c, d, e],
      ),
      retainedIds,
    );
    assert.equal(
      (await queryOne<{ trainer_id: number }>(
        database,
        'SELECT trainer_id FROM champion WHERE region_id=1',
      ))!.trainer_id,
      b,
    );
    assert.equal(
      (await queryOne<{ total: number }>(database, 'SELECT COUNT(*) AS total FROM tour'))!.total,
      0,
    );
    const saved = (await getTitleScope(database, { kind: 'champion', region_id: 1 })).scope;
    const keyIds = saved.reigns.map((row) => row.id);
    const sameYear = {
      ...saved,
      reigns: [
        { ...saved.reigns[0] },
        { ...saved.reigns[1], ends_on: '2035-01-01' },
        reign(a, '2035-01-01', '2035-02-01'),
        reign(b, '2035-02-01'),
      ],
    };
    await apply(database, await reviewTitleDraft(database, await draftFor([sameYear])));
    assert.deepEqual(
      (await getTitleScope(database, saved)).scope.reigns.slice(0, 2).map((row) => row.id),
      keyIds,
    );
    const stableRows = await queryAll(database, 'SELECT * FROM champion WHERE region_id=1');
    const noOpDraft = await draftFor([(await getTitleScope(database, saved)).scope]);
    const noOp = await reviewTitleDraft(database, noOpDraft);
    assert.equal(noOp.edits.length, 0);
    const noOpState = await readTitleState(database);
    await apply(database, noOp);
    assert.equal((await readTitleState(database)).snapshot, noOpState.snapshot);
    assert.deepEqual(
      await queryAll(database, 'SELECT * FROM champion WHERE region_id=1'),
      stableRows,
    );
    await rejects(() => apply(database, noOp), /already applied/);

    const invalidCases: Array<{ label: string; scopes: ScopeDraft[] }> = [
      {
        label: 'capacity',
        scopes: [
          scope(
            'elite_four',
            2,
            [a, b, c, d, e].map((id) => reign(id)),
          ),
        ],
      },
      { label: 'overlapping', scopes: [scope('champion', 2, [reign(a), reign(a, '2021-01-01')])] },
      {
        label: 'overlaps Champion',
        scopes: [scope('champion', 2, [reign(a)]), scope('elite_four', 2, [reign(a)])],
      },
      { label: 'exact start', scopes: [scope('champion', 2, [{ ...reign(a), starts_on: '' }])] },
      { label: 'after the save', scopes: [scope('champion', 2, [reign(a, '2040-01-01')])] },
      {
        label: 'Select an existing',
        scopes: [scope('champion', 2, [{ ...reign(a), trainer_id: null }])],
      },
      {
        label: 'name and id',
        scopes: [scope('champion', 2, [{ ...reign(a), trainer_name: 'Wrong identity' }])],
      },
      { label: 'before this trainer', scopes: [scope('champion', 2, [reign(a, '1800-01-01')])] },
      {
        label: 'cannot revert',
        scopes: [{ ...(await getTitleScope(database, saved)).scope, adopt: false }],
      },
      {
        label: 'does not belong',
        scopes: [scope('champion', 2, [{ ...reign(a), id: keyIds[0] }])],
      },
      { label: 'unsupported', scopes: [scope('champion', null, [reign(a)], true)] },
      {
        label: 'Region name and id',
        scopes: [{ ...scope('champion', 2, []), region_name: 'Wrong region' }],
      },
      { label: 'only once', scopes: [scope('champion', 2, []), scope('champion', 2, [])] },
      { label: 'End date', scopes: [scope('champion', 2, [reign(a, '2020-01-01', '2020-01-01')])] },
    ];
    for (const invalid of invalidCases) {
      const reviewed = await reviewTitleDraft(database, await draftFor(invalid.scopes));
      assert.equal(reviewed.canApply, false, invalid.label);
      assert(
        reviewed.issues.some((issue) =>
          issue.message.toLowerCase().includes(invalid.label.toLowerCase()),
        ),
        JSON.stringify(reviewed.issues),
      );
      rejectionCases += 1;
    }
    // Holding titles in different regions is historically permitted.
    await apply(
      database,
      await reviewTitleDraft(database, await draftFor([scope('champion', 2, [reign(a)])])),
    );
    const currentScope = (await getTitleScope(database, saved)).scope;
    const vacancy = {
      ...currentScope,
      reigns: currentScope.reigns.map((row, index) =>
        index === currentScope.reigns.length - 1 ? { ...row, ends_on: '2036-01-01' } : row,
      ),
    };
    const vacancyReview = await reviewTitleDraft(database, await draftFor([vacancy]));
    assert.deepEqual(vacancyReview.projections[0].after, []);
    await apply(database, vacancyReview);
    assert.equal(
      (await queryOne<{ total: number }>(
        database,
        'SELECT COUNT(*) AS total FROM champion WHERE region_id=1',
      ))!.total,
      0,
    );
    await apply(database, await reviewTitleDraft(database, await draftFor([currentScope])));
    const global = scope(
      'grand_champion',
      null,
      [reign(a, '2020-01-01', '2032-01-01'), reign(b, '2032-01-01')],
      true,
    );
    await apply(database, await reviewTitleDraft(database, await draftFor([global])));
    const now = await readTitleState(database);
    const clockId = (await queryOne<{ id: number }>(
      database,
      'SELECT id FROM game_state ORDER BY last_played_at DESC,id DESC LIMIT 1',
    ))!.id;
    await runInTransaction(database, async () => {
      await refreshAdoptedTitles(database, '2025-01-01');
      await updateSimulationClock(database, clockId, '2025-01-01', '00:00');
    });
    assert.equal(
      (await queryOne<{ trainer_id: number }>(
        database,
        'SELECT trainer_id FROM champion WHERE region_id=1',
      ))!.trainer_id,
      a,
    );
    assert.equal(
      (await queryOne<{ trainer_id: number }>(database, 'SELECT trainer_id FROM grand_champion'))!
        .trainer_id,
      a,
    );
    await runInTransaction(database, async () => {
      await refreshAdoptedTitles(database, now.gameDate);
      await updateSimulationClock(database, clockId, now.gameDate, '00:00');
    });
    const dryRunBefore = await peakSchemaSnapshot(database);
    await advanceSimulation(database, {
      mode: 'byTime',
      step: 'day',
      amount: 1,
      gameStateId: clockId,
      maxOps: 1,
      dryRun: true,
    });
    assert.equal(await peakSchemaSnapshot(database), dryRunBefore);
    await rejects(() => populateDefaultTrainers(database), /cannot overwrite adopted/);

    const newScope = (await getTitleScope(database, { kind: 'champion', region_id: 2 })).scope;
    const ready = await reviewTitleDraft(database, await draftFor([newScope]));
    const tampered = JSON.parse(JSON.stringify(ready.draft)) as TitleDraft;
    tampered.scopes[0].reigns[0].notes = 'Tampered after review';
    await rejects(
      () =>
        applyTitleDraft(database, {
          draft: tampered,
          nonce: ready.nonce,
          token: ready.token,
          confirm: true,
        }),
      /changed after review/,
    );
    const other = await copy(database, join(directory, 'other-save.sqlite'));
    connections.push(other);
    await rejects(() => apply(other, ready), /different or changed save/);
    await runStatement(database, 'UPDATE game_state SET "current_date"=\'2036-08-02\' WHERE id=?', [
      clockId,
    ]);
    await rejects(() => apply(database, ready), /different or changed save/);
    await runStatement(database, 'UPDATE game_state SET "current_date"=? WHERE id=?', [
      now.gameDate,
      clockId,
    ]);

    await runStatement(
      database,
      `CREATE TRIGGER reject_title_projection BEFORE INSERT ON champion WHEN NEW.region_id=2 BEGIN SELECT RAISE(ABORT,'injected late projection failure'); END`,
    );
    const failureScope = { ...newScope, adopt: true };
    const beforeFailure = await peakSchemaSnapshot(database);
    const failureReview = await reviewTitleDraft(database, await draftFor([failureScope]));
    await rejects(() => apply(database, failureReview), /injected late projection failure/);
    assert.equal(await peakSchemaSnapshot(database), beforeFailure);
    await runStatement(database, 'DROP TRIGGER reject_title_projection');

    const importState = await readTitleState(database);
    const parsed = parseTitleSource(
      importState,
      `As of: May 2036\nKanto: (Official Establishment: 1996)\n${name(a)}: 2020-2021\nMissing Person: 2021-present\nE4:\n${name(b)}: 2020\nTorren: (Official Establishment: 2016)\n${name(a)}: 2020-present\nUnparsed reference text`,
      'history.txt',
    );
    assert.equal(parsed.draft.scopes.length, 3);
    assert.equal(parsed.draft.scopes[0].reigns[0].trainer_id, a);
    assert.equal(parsed.draft.scopes[0].reigns[0].starts_on, '');
    assert.equal(parsed.draft.scopes[0].reigns[1].trainer_id, null);
    assert.equal(parsed.draft.scopes[2].region_id, null);
    assert(parsed.unparsed.length > 0);
    const duplicate = parseTitleSource(
      {
        ...importState,
        trainers: [...importState.trainers, { id: -1, name: name(a), birthdate: null, active: true }],
      },
      `Kanto: (Official Establishment: 1996)\n${name(a)}: 2020-present`,
      'duplicate.txt',
    );
    assert.equal(duplicate.draft.scopes[0].reigns[0].trainer_id, null);
    assert.deepEqual(
      (
        await importTitleSource(database, {
          text: JSON.stringify(parsed.draft),
          filename: 'draft.json',
        })
      ).draft,
      parsed.draft,
    );
    const http = await verifyHttp(database, source);
    const peak = await copy(database, join(directory, 'peak-v2.sqlite'));
    connections.push(peak);
    const peakBackup = await copy(peak, join(directory, 'peak-v2-before.sqlite'));
    connections.push(peakBackup);
    await transitionTrainerPeakSchema(peak, peakBackup);
    const peakScope = await getTitleScope(peak, { kind: 'champion', region_id: 2 });
    await apply(
      peak,
      await reviewTitleDraft(peak, {
        version: 1,
        saveKey: peakScope.saveKey,
        snapshot: peakScope.snapshot,
        scopes: [peakScope.scope],
      }),
    );
    assert.deepEqual(
      await queryAll(database, 'SELECT * FROM champion WHERE region_id<>1 ORDER BY id'),
      championsBefore,
    );
    assert.deepEqual(await preservedTables(database), unchanged);
    await checkDatabaseIntegrity(database);
    assert.equal(await hashFile(sourcePath), sourceHash);
    console.log(
      JSON.stringify(
        {
          directory,
          sourceUnchanged: true,
          preservedTables: unchanged.size,
          rejectionCases,
          sameYearStints: true,
          equalE4Capacity: true,
          historicalCrossRegion: true,
          adoptionAndVacancy: true,
          stableProjectionIds: true,
          readOnlyLegacySupport: true,
          staleTamperedCrossSaveReplayRejected: true,
          lateFailureRollback: true,
          clockProjectionAndDryRun: true,
          sourceMappingAndHeldDates: true,
          http,
        },
        null,
        2,
      ),
    );
  } finally {
    for (const connection of connections.reverse()) await closeDatabase(connection);
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
