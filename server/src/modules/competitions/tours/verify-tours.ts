import assert from 'assert/strict';
import { createHash } from 'crypto';
import { mkdtemp, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import express from 'express';
import sqlite3 from 'sqlite3';
import {
  closeDatabase,
  openDatabase,
  queryAll,
  queryOne,
  runStatement,
} from '../../../infrastructure/database/sqlite';
import {
  checkDatabaseIntegrity,
  transitionTitleHistorySchema,
} from '../../../infrastructure/database/titleHistorySchema';
import { peakSchemaSnapshot } from '../../../infrastructure/database/trainerPeakSchema';
import { transitionTrainerPeakSchema } from '../../../infrastructure/database/trainerPeakSchema';
import sqliteHelpers = require('../../../infrastructure/database/sqlite');
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import {
  generateTourRecord,
  generateTourSeries,
  tourCalendar,
} from '../../../generators/tours/tourResults';
import { readTitleState, titleDigest } from '../title-history/title-history.repository';
import { findLeagueOverview } from '../league/league.repository';
import { isStageComplete } from '../../simulation/world-simulation/simulation.repository';
import { applyTour, getTourContext, listTours, proposeTour, reviewTour } from './tour.service';
import { createTourRouter } from './tour.routes';
import type { TourBrief, TourDraft, TourRecord, TourReview } from './tour.types';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
let rejected = 0;
async function reject(work: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  await assert.rejects(work, pattern);
  rejected += 1;
}
async function hashFile(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}
async function fingerprints(database: sqlite3.Database): Promise<Map<string, string>> {
  const tables = await queryAll<{ name: string }>(
    database,
    "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
  );
  const mutable = new Set([
    'tour',
    'tour_series',
    'tour_stop',
    'tour_battle',
    'tour_reign_draft',
    'title_scope',
    'title_reign',
    'champion',
    'elite_four',
    'grand_champion',
    'sqlite_sequence',
    'tournament_template',
    'tournament_event',
    'stage_template',
    'stage_event',
    'tournament_participant',
    'team_member',
  ]);
  const hashes = new Map<string, string>();
  for (const { name } of tables.filter((table) => !mutable.has(table.name)))
    hashes.set(
      name,
      titleDigest(
        (await queryAll(database, `SELECT * FROM "${name.replace(/"/g, '""')}"`))
          .map((row) => JSON.stringify(row))
          .sort(),
      ),
    );
  return hashes;
}
const save = async (database: sqlite3.Database, review: TourReview): Promise<number> => {
  assert.equal(review.canApply, true, JSON.stringify(review.issues));
  return (
    await applyTour(database, {
      draft: review.draft,
      nonce: review.nonce,
      token: review.token,
      confirm: true,
    })
  ).tourId;
};

async function httpChecks(database: sqlite3.Database, legacy: sqlite3.Database): Promise<string> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    '/tours',
    createTourRouter(() => database),
  );
  app.use(
    '/legacy',
    createTourRouter(() => legacy),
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
    const url = `http://127.0.0.1:${address.port}`;
    assert.equal((await fetch(`${url}/tours?page=1&pageSize=1`)).status, 200);
    const old = await fetch(`${url}/legacy/context`);
    assert.equal(old.status, 200);
    assert.equal(
      ((await old.json()) as { data: { schemaReady: boolean } }).data.schemaReady,
      false,
    );
    for (const path of [
      '/tours?page=0',
      '/tours?page=abc',
      '/tours?page=10abc',
      '/tours?pageSize=101',
      '/tours/context?tourId=0',
    ]) {
      assert.equal((await fetch(url + path)).status, 400);
      rejected += 1;
    }
    const first = (await listTours(database, 1, 1, undefined)).tours[0];
    const context = await getTourContext(database, first.id);
    assert(context.draft);
    const post = (path: string, body: unknown): Promise<Response> =>
      fetch(`${url}/tours/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const response = await post('review', context.draft);
    assert.equal(response.status, 200);
    const reviewed = ((await response.json()) as { data: TourReview }).data;
    assert.equal(
      (
        await post('apply', {
          draft: reviewed.draft,
          nonce: reviewed.nonce,
          token: reviewed.token,
          confirm: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post('apply', {
          draft: reviewed.draft,
          nonce: reviewed.nonce,
          token: reviewed.token,
          confirm: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await post('apply', {
          draft: reviewed.draft,
          nonce: reviewed.nonce,
          token: reviewed.token,
          confirm: true,
        })
      ).status,
      409,
    );
    return 'passed';
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM')
      return 'not executed: sandbox denied local listener';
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
  const directory = await mkdtemp(join(tmpdir(), 'pokemon-tour-results-'));
  const source = await openDatabase(sourcePath, sqlite3.OPEN_READONLY);
  const target = join(directory, 'world.sqlite');
  await runStatement(source, 'VACUUM INTO ?', [target]);
  const database = await openDatabase(target);
  await runStatement(database, 'PRAGMA foreign_keys=ON');
  try {
    const preserved = await fingerprints(database);
    const legacy = await getTourContext(source, null);
    const people = await queryAll<{ id: number; fname: string; lname: string }>(
      database,
      "SELECT id,fname,lname FROM trainer WHERE birthdate<='1990-01-01' ORDER BY id LIMIT 5",
    );
    const [a, b, c, d, e] = people.map((person) => person.id);
    const name = (id: number): string => {
      const trainer = people.find((trainer) => trainer.id === id)!;
      return `${trainer.fname} ${trainer.lname}`.trim();
    };
    const venues = legacy.venues.filter((venue) => venue.region_id === 1).slice(0, 15);
    assert.equal(venues.length, 15);
    const brief: TourBrief = {
      trainer_a_id: a,
      trainer_b_id: b,
      host_region_id: 1,
      purpose: 'friendly',
      contested_scope: null,
      winner_id: a,
      relative_strength: 'even',
      favored_trainer_id: null,
      year: 2022,
      month: 8,
      starts_on: '2022-08-01',
      venue_ids: venues.map((venue) => venue.id),
      locked_series: [
        { ordinal: 1, wins_a: 5, wins_b: 0 },
        { ordinal: 2, wins_a: 5, wins_b: 0 },
      ],
      generate_scores: true,
      seed: 'tour-acceptance',
      parent_stage_event_id: null,
      participant_a_id: null,
      participant_b_id: null,
      round: null,
      group_label: null,
      nickname: null,
      source_ref: 'Synthetic fixture',
      notes: null,
    };
    const examples = [
      {
        scores: [
          [5, 0],
          [5, 0],
        ],
        days: 7,
        breaks: [4],
      },
      {
        scores: [
          [5, 4],
          [5, 3],
        ],
        days: 10,
        breaks: [6],
      },
      {
        scores: [
          [4, 5],
          [5, 4],
          [5, 4],
        ],
        days: 17,
        breaks: [6, 12],
      },
      {
        scores: [
          [5, 1],
          [4, 5],
          [5, 4],
        ],
        days: 15,
        breaks: [4, 10],
      },
    ];
    for (const example of examples) {
      const locked_series = example.scores.map(([wins_a, wins_b], index) => ({
        ordinal: index + 1,
        wins_a,
        wins_b,
      }));
      const record = generateTourRecord(
        { ...brief, locked_series },
        venues,
        legacy.gameDate,
        seededRandom(brief.seed),
      );
      const calendar = tourCalendar(record.tour.starts_on, record.series);
      assert.equal(calendar.length, example.days);
      assert.deepEqual(
        calendar.filter((day) => day.stop_ordinal === null).map((day) => day.day),
        example.breaks,
      );
      assert.deepEqual(
        record.series.map((score) => [score.wins_a, score.wins_b]),
        example.scores,
      );
      assert(record.battles.every((battle) => battle.score_a === 6 || battle.score_b === 6));
    }
    assert.deepEqual(
      generateTourRecord(brief, venues, legacy.gameDate, seededRandom('fixed')),
      generateTourRecord(brief, venues, legacy.gameDate, seededRandom('fixed')),
    );
    assert.throws(
      () =>
        generateTourRecord(
          { ...brief, venue_ids: [venues[0].id] },
          venues,
          legacy.gameDate,
          seededRandom('short'),
        ),
      /needs .* venues/,
    );
    assert.throws(
      () =>
        generateTourSeries(
          {
            ...brief,
            locked_series: [
              { ordinal: 1, wins_a: 0, wins_b: 5 },
              { ordinal: 2, wins_a: 0, wins_b: 5 },
            ],
          },
          seededRandom('impossible'),
        ),
      /No legal/,
    );
    for (const relative_strength of ['even', 'slight', 'clear', 'overwhelming'] as const)
      for (let seed = 0; seed < 50; seed += 1) {
        const scores = generateTourSeries(
          {
            ...brief,
            locked_series: [],
            relative_strength,
            favored_trainer_id: relative_strength === 'even' ? null : b,
          },
          seededRandom(`${relative_strength}:${seed}`),
        );
        assert.equal(scores.filter((score) => score.wins_a === 5).length, 2);
        assert(scores.length <= 3);
      }
    const monthFit = generateTourRecord(
      { ...brief, starts_on: null },
      venues,
      legacy.gameDate,
      seededRandom('month-fit'),
    );
    assert.equal(monthFit.tour.starts_on.slice(0, 7), '2022-08');
    assert.equal(monthFit.tour.ends_on!.slice(0, 7), '2022-08');
    const crossMonth = generateTourRecord(
      { ...brief, starts_on: '2022-08-29' },
      venues,
      legacy.gameDate,
      seededRandom('cross-month'),
    );
    assert.equal(crossMonth.tour.ends_on, '2022-09-04');
    const legacyDraft = await proposeTour(source, {
      saveKey: legacy.saveKey,
      snapshot: legacy.snapshot,
      tourId: null,
      brief,
    });
    assert.equal((await reviewTour(source, legacyDraft)).canApply, false);
    await transitionTitleHistorySchema(database, source);
    const bind = async (record: TourRecord): Promise<TourDraft> => {
      const context = await getTourContext(database, record.tour.id);
      return {
        version: 1,
        saveKey: context.saveKey,
        snapshot: context.snapshot,
        record,
        reigns: null,
        reign_links: context.draft?.reign_links ?? [],
      };
    };
    const raw = generateTourRecord(brief, venues, legacy.gameDate, seededRandom('full'));
    const leagueBefore = await findLeagueOverview(database);
    const fullReview = await reviewTour(database, await bind(raw));
    assert.equal(fullReview.coverage.mode, 'complete');
    const fullId = await save(database, fullReview);
    await reject(() => save(database, fullReview), /already applied/);
    const reopened = await getTourContext(database, fullId);
    assert(reopened.draft);
    assert.equal(reopened.draft.record.battles.length, 10);
    assert.equal(reopened.draft.record.stops.length, 15);
    assert.equal(
      reopened.draft.record.stops.filter((stop) => stop.scheduled_on === null).length,
      9,
    );
    const summary = clone(raw);
    summary.battles = [];
    summary.stops = [];
    const summaryReview = await reviewTour(database, await bind(summary));
    assert.equal(summaryReview.coverage.mode, 'summary');
    const summaryId = await save(database, summaryReview);
    assert.equal((await getTourContext(database, summaryId)).draft!.record.battles.length, 0);
    const partial = clone(raw);
    partial.battles = partial.battles.slice(0, 1);
    partial.battles[0].score_a = null;
    partial.battles[0].score_b = null;
    const partialReview = await reviewTour(database, await bind(partial));
    assert.equal(partialReview.coverage.mode, 'partial');
    await save(database, partialReview);
    assert.deepEqual(await findLeagueOverview(database), leagueBefore);
    const invalid: Array<(record: TourRecord) => void> = [
      (record) => {
        record.tour.winner_id = b;
      },
      (record) => {
        record.battles[0].score_b = null;
      },
      (record) => {
        record.battles[0].winner_id = c;
      },
      (record) => {
        record.battles[4].winner_id = b;
      },
      (record) => {
        record.battles[1].ordinal = 1;
      },
      (record) => {
        record.battles[0].daily_slot = 2;
      },
      (record) => {
        record.stops[3].scheduled_on = '2022-08-04';
      },
      (record) => {
        record.tour.starts_on = '2040-01-01';
      },
      (record) => {
        record.series.push({ ordinal: 3, wins_a: 5, wins_b: 0, source: 'authored' });
      },
      (record) => {
        record.tour.purpose = 'cup';
      },
    ];
    for (const edit of invalid) {
      const record = clone(raw);
      edit(record);
      const review = await reviewTour(database, await bind(record));
      assert.equal(review.canApply, false, JSON.stringify(record));
      rejected += 1;
    }
    const tamperReview = await reviewTour(database, await bind(raw));
    const tampered = clone(tamperReview.draft);
    tampered.record.tour.notes = 'changed';
    await reject(
      () =>
        applyTour(database, {
          draft: tampered,
          nonce: tamperReview.nonce,
          token: tamperReview.token,
          confirm: true,
        }),
      /changed after review/,
    );
    await save(database, await reviewTour(database, await bind(summary)));
    await reject(() => save(database, tamperReview), /different or changed/);
    const otherFile = join(directory, 'other.sqlite');
    await runStatement(database, 'VACUUM INTO ?', [otherFile]);
    const other = await openDatabase(otherFile);
    try {
      const ready = await reviewTour(database, await bind(raw));
      await reject(() => save(other, ready), /different or changed/);
    } finally {
      await closeDatabase(other);
    }

    const alolaVenues = legacy.venues.filter((venue) => venue.region_id === 7);
    const sunne = alolaVenues.find((venue) => venue.name === 'Altar of the Sunne')!,
      moone = alolaVenues.find((venue) => venue.name === 'Altar of the Moone')!;
    const alolaIds = [
      sunne.id,
      ...alolaVenues
        .filter((venue) => venue.id !== sunne.id && venue.id !== moone.id)
        .slice(0, 13)
        .map((venue) => venue.id),
      moone.id,
    ];
    assert.equal(alolaIds.length, 15);
    for (const example of examples.slice(2)) {
      const record = generateTourRecord(
        {
          ...brief,
          host_region_id: 7,
          venue_ids: alolaIds,
          locked_series: example.scores.map(([wins_a, wins_b], index) => ({
            ordinal: index + 1,
            wins_a,
            wins_b,
          })),
        },
        alolaVenues,
        legacy.gameDate,
        seededRandom('alola'),
      );
      assert.equal((await reviewTour(database, await bind(record))).canApply, true);
      assert.equal(record.stops[14].scheduled_on, example.days === 17 ? '2022-08-17' : null);
    }

    // Controlled title fixture: all other trainers/Pokemon/ratings remain unchanged.
    await runStatement(database, 'DELETE FROM champion WHERE region_id=1');
    await runStatement(database, 'DELETE FROM elite_four WHERE region_id=1');
    await runStatement(database, 'INSERT INTO champion(trainer_id,region_id) VALUES (?,1)', [a]);
    for (const trainer of [b, c, d, e])
      await runStatement(database, 'INSERT INTO elite_four(trainer_id,region_id) VALUES (?,1)', [
        trainer,
      ]);
    const retained = await queryAll(
      database,
      'SELECT * FROM elite_four WHERE trainer_id IN (?,?,?) AND region_id=1 ORDER BY id',
      [c, d, e],
    );
    const titleRecord = generateTourRecord(
      {
        ...brief,
        purpose: 'title',
        contested_scope: { kind: 'champion', region_id: 1 },
        winner_id: b,
        locked_series: [
          { ordinal: 1, wins_a: 0, wins_b: 5 },
          { ordinal: 2, wins_a: 0, wins_b: 5 },
        ],
      },
      venues,
      legacy.gameDate,
      seededRandom('promotion'),
    );
    const withReigns = async (): Promise<TourDraft> => {
      const draft = await bind(titleRecord);
      const state = await readTitleState(database);
      const end = titleRecord.tour.ends_on!;
      const row = (id: number, key: string, starts_on: string, ends_on: string | null) => ({
        key,
        id: null,
        trainer_id: id,
        trainer_name: name(id),
        starts_on,
        ends_on,
        source_ref: 'Authored fixture',
        notes: null,
      });
      draft.reigns = {
        version: 1,
        saveKey: state.saveKey,
        snapshot: state.snapshot,
        scopes: [
          {
            kind: 'champion',
            region_id: 1,
            region_name: state.regions.find((region) => region.id === 1)!.name,
            adopt: true,
            reigns: [row(a, 'old', '2020-01-01', end), row(b, 'new', end, null)],
          },
          {
            kind: 'elite_four',
            region_id: 1,
            region_name: state.regions.find((region) => region.id === 1)!.name,
            adopt: true,
            reigns: [
              row(b, 'promoted', '2020-01-01', end),
              ...[c, d, e].map((id) => row(id, `kept-${id}`, '2020-01-01', null)),
            ],
          },
        ],
      };
      draft.reign_links = [
        { scope: { kind: 'champion', region_id: 1 }, key: 'old', role: 'ending' },
        { scope: { kind: 'champion', region_id: 1 }, key: 'new', role: 'acquisition' },
        { scope: { kind: 'elite_four', region_id: 1 }, key: 'promoted', role: 'ending' },
      ];
      return draft;
    };
    await runStatement(
      database,
      "CREATE TRIGGER fail_tour_bundle BEFORE INSERT ON champion WHEN NEW.region_id=1 BEGIN SELECT RAISE(ABORT,'injected projection failure'); END",
    );
    const beforeFailure = await peakSchemaSnapshot(database);
    const failureReview = await reviewTour(database, await withReigns());
    await reject(() => save(database, failureReview), /injected projection failure/);
    assert.equal(await peakSchemaSnapshot(database), beforeFailure);
    await runStatement(database, 'DROP TRIGGER fail_tour_bundle');
    const lateReview = await reviewTour(database, await withReigns());
    const beforeLinksFailure = await peakSchemaSnapshot(database);
    const originalRun = sqliteHelpers.runStatement;
    let endingWrites = 0;
    Object.defineProperty(sqliteHelpers, 'runStatement', {
      value: async (...parameters: Parameters<typeof originalRun>) => {
        if (
          parameters[1].startsWith('UPDATE title_reign SET ending_tour_id=?') &&
          ++endingWrites === 2
        )
          throw new Error('injected final link failure');
        return originalRun(...parameters);
      },
    });
    try {
      await reject(() => save(database, lateReview), /injected final link failure/);
    } finally {
      Object.defineProperty(sqliteHelpers, 'runStatement', { value: originalRun });
    }
    assert.equal(await peakSchemaSnapshot(database), beforeLinksFailure);
    const promotionId = await save(database, await reviewTour(database, await withReigns()));
    assert.equal(
      (await queryOne<{ trainer_id: number }>(
        database,
        'SELECT trainer_id FROM champion WHERE region_id=1',
      ))!.trainer_id,
      b,
    );
    assert.deepEqual(
      await queryAll(
        database,
        'SELECT * FROM elite_four WHERE trainer_id IN (?,?,?) AND region_id=1 ORDER BY id',
        [c, d, e],
      ),
      retained,
    );
    assert.equal(
      (await queryOne<{ total: number }>(
        database,
        'SELECT COUNT(*) AS total FROM title_reign WHERE acquisition_tour_id=? OR ending_tour_id=?',
        [promotionId, promotionId],
      ))!.total,
      3,
    );
    const edit = (await getTourContext(database, promotionId)).draft!;
    edit.record.tour.notes = 'Reviewed metadata correction';
    assert.equal(await save(database, await reviewTour(database, edit)), promotionId);

    for (const stageType of ['group', 'single_elim']) {
      const template = (
        await runStatement(
          database,
          "INSERT INTO tournament_template(name) VALUES ('Synthetic Cup')",
        )
      ).lastInsertId;
      const st = (
        await runStatement(
          database,
          "INSERT INTO stage_template(tournament_template_id,seq,stage_type,fixture_kind) VALUES (?,1,?,'tour')",
          [template, stageType],
        )
      ).lastInsertId;
      const event = (
        await runStatement(database, 'INSERT INTO tournament_event(template_id) VALUES (?)', [
          template,
        ])
      ).lastInsertId;
      const stage = (
        await runStatement(
          database,
          'INSERT INTO stage_event(tournament_event_id,stage_template_id) VALUES (?,?)',
          [event, st],
        )
      ).lastInsertId;
      const pa = (
        await runStatement(
          database,
          'INSERT INTO tournament_participant(stage_event_id) VALUES (?)',
          [stage],
        )
      ).lastInsertId;
      const pb = (
        await runStatement(
          database,
          'INSERT INTO tournament_participant(stage_event_id) VALUES (?)',
          [stage],
        )
      ).lastInsertId;
      await runStatement(
        database,
        'INSERT INTO team_member(participant_id,trainer_id) VALUES (?,?),(?,?)',
        [pa, a, pb, b],
      );
      assert.equal(await isStageComplete(database, stage), false);
      const cup = clone(raw);
      cup.tour.purpose = 'cup';
      cup.tour.parent_stage_event_id = stage;
      cup.tour.participant_a_id = pa;
      cup.tour.participant_b_id = pb;
      cup.tour.round = 1;
      await save(database, await reviewTour(database, await bind(cup)));
      assert.equal(await isStageComplete(database, stage), true);
      cup.tour.trainer_a_id = c;
      assert.equal((await reviewTour(database, await bind(cup))).canApply, false);
      rejected += 1;
    }
    const http = await httpChecks(database, source);
    const peakFile = join(directory, 'peak-v2.sqlite');
    await runStatement(database, 'VACUUM INTO ?', [peakFile]);
    const peak = await openDatabase(peakFile);
    await runStatement(peak, 'PRAGMA foreign_keys=ON');
    const peakBackupFile = join(directory, 'peak-v2-before.sqlite');
    await runStatement(peak, 'VACUUM INTO ?', [peakBackupFile]);
    const peakBackup = await openDatabase(peakBackupFile, sqlite3.OPEN_READONLY);
    try {
      await transitionTrainerPeakSchema(peak, peakBackup);
      const context = await getTourContext(peak, null);
      const proposal = await proposeTour(peak, {
        saveKey: context.saveKey,
        snapshot: context.snapshot,
        tourId: null,
        brief,
      });
      await save(peak, await reviewTour(peak, proposal));
    } finally {
      await closeDatabase(peakBackup);
      await closeDatabase(peak);
    }
    await checkDatabaseIntegrity(database);
    assert.deepEqual(await fingerprints(database), preserved);
    assert.equal(await hashFile(sourcePath), sourceHash);
    console.log(
      JSON.stringify(
        {
          directory,
          sourceUnchanged: true,
          preservedTables: preserved.size,
          rejected,
          schedulingExamples: 4,
          seedDeterministic: true,
          summaryPartialFull: true,
          alolaLiteralDay17: true,
          atomicReignTourRollback: true,
          stableHolderIds: true,
          cupStages: ['group', 'single_elim'],
          http,
        },
        null,
        2,
      ),
    );
  } finally {
    await closeDatabase(database);
    await closeDatabase(source);
  }
}
if (require.main === module)
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
