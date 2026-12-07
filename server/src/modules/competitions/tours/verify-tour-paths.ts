import assert from 'assert/strict';
import { createHash } from 'crypto';
import { mkdtemp, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import sqlite3 from 'sqlite3';
import sqliteHelpers = require('../../../infrastructure/database/sqlite');
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateTourPath } from '../../../generators/tours/tourPath';
import { generateTourRecord, tourCalendar } from '../../../generators/tours/tourResults';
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
import { applyTour, getTourContext, proposeTourPath, reviewTour } from './tour.service';
import type { TourVenue } from './tour.types';
import type { TourBrief, TourDraft } from './tour.validation';

const hash = async (file: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
async function main(): Promise<void> {
  assert.equal(process.argv[2], '--database');
  assert.equal(process.argv.length, 4);
  const file = resolve(process.argv[3]),
    beforeHash = await hash(file);
  const source = await openDatabase(file, sqlite3.OPEN_READONLY);
  const directory = await mkdtemp(join(tmpdir(), 'pokemon-tour-paths-'));
  const target = join(directory, 'world.sqlite');
  await runStatement(source, 'VACUUM INTO ?', [target]);
  const database = await openDatabase(target);
  await runStatement(database, 'PRAGMA foreign_keys=ON');
  try {
    const original = await getTourContext(source, null);
    const populationCounts = await queryOne(
      database,
      'SELECT (SELECT COUNT(*) FROM trainer) trainers,(SELECT COUNT(*) FROM pokemon) pokemon',
    );
    const route = (regionId: number, seed: string) =>
      generateTourPath(
        original.venues,
        original.venueCities,
        {
          region_id: regionId,
          alola: original.regions.find((region) => region.id === regionId)!.name === 'Alola',
          locks: [],
          new_venues: [],
        },
        seededRandom(seed),
      );
    let regionalRoutes = 0;
    for (const region of original.regions) {
      if (original.venues.filter((venue) => venue.region_id === region.id).length < 15) {
        assert.throws(() => route(region.id, 'short'), /only .* available/);
        continue;
      }
      for (let seed = 0; seed < 5; seed++) {
        const proposal = route(region.id, String(seed));
        assert.equal(proposal.stops.length, 15);
        assert.equal(new Set(proposal.stops.map((stop) => stop.stadium_id)).size, 15);
        assert(proposal.stops.every((stop) => stop.scheduled_on === null));
        if (region.name === 'Alola') {
          assert.equal(proposal.stops[0].venue_name, 'Altar of the Sunne');
          assert.equal(proposal.stops[14].venue_name, 'Altar of the Moone');
        }
        regionalRoutes++;
      }
    }
    assert.deepEqual(route(1, 'stable'), route(1, 'stable'));
    assert.notDeepEqual(route(1, 'one').stops, route(1, 'two').stops);
    const fixture: TourVenue[] = Array.from({ length: 25 }, (_, index) => ({
      id: index + 1,
      name: `Arena ${index + 1}`,
      city_name: `City ${index + 1}`,
      city_id: index + 1,
      region_id: 1,
      capacity: index === 1 ? 100000 : 10000,
      population: 100000,
      x_coordinate: index === 2 ? 0.95 : 0.01 * index,
      y_coordinate: 0.1,
    }));
    const input = {
      region_id: 1,
      alola: false,
      locks: [{ ordinal: 1, stadium_id: 1 }],
      new_venues: [],
    };
    let highCapacity = 0,
      plain = 0;
    for (let seed = 0; seed < 100; seed++) {
      const path = generateTourPath(fixture, [], input, seededRandom(`preference:${seed}`));
      assert.equal(path.stops[0].stadium_id, 1);
      if (path.stops.some((stop) => stop.stadium_id === 2)) highCapacity++;
      if (path.stops.some((stop) => stop.stadium_id === 4)) plain++;
      const furthest = Math.max(
        ...path.stops.map(
          (stop) => fixture.find((venue) => venue.id === stop.stadium_id)!.x_coordinate!,
        ),
      );
      assert(
        Math.abs(path.distance - furthest) < 1e-9,
        'Collinear route from the leftmost locked stop must not double back',
      );
    }
    assert(highCapacity > plain);
    const missing = [...fixture, { ...fixture[0], id: 999, x_coordinate: null }];
    assert(
      generateTourPath(missing, [], input, seededRandom('missing')).warnings.some((warning) =>
        warning.includes('Excluded 1'),
      ),
    );
    assert.throws(
      () =>
        generateTourPath(
          missing,
          [],
          { ...input, locks: [{ ordinal: 1, stadium_id: 999 }] },
          seededRandom('bad'),
        ),
      /lacks valid coordinates/,
    );
    assert.throws(
      () =>
        generateTourPath(
          fixture,
          [],
          {
            ...input,
            locks: [
              { ordinal: 1, stadium_id: 1 },
              { ordinal: 2, stadium_id: 1 },
            ],
          },
          seededRandom('bad'),
        ),
      /different stops and venues/,
    );
    const zero = fixture.map((venue) => ({ ...venue, capacity: null }));
    assert.equal(generateTourPath(zero, [], input, seededRandom('zero')).stops.length, 15);
    await transitionTitleHistorySchema(database, source);
    const context = await getTourContext(database, null);
    const body = {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: null,
      region_id: 1,
      seed: 'service',
      locks: [],
      new_venues: [],
    };
    const proposed = await proposeTourPath(database, body);
    assert.equal(proposed.stops.length, 15);
    await assert.rejects(
      () => proposeTourPath(database, { ...body, snapshot: '0'.repeat(64) }),
      /context changed/,
    );
    const people = await queryAll<{ id: number }>(
      database,
      "SELECT id FROM trainer WHERE birthdate<'1990-01-01' ORDER BY id LIMIT 2",
    );
    const brief: TourBrief = {
      trainer_a_id: people[0].id,
      trainer_b_id: people[1].id,
      host_region_id: 1,
      purpose: 'friendly',
      contested_scope: null,
      winner_id: people[0].id,
      relative_strength: 'even',
      favored_trainer_id: null,
      year: 2022,
      month: 8,
      starts_on: '2022-08-01',
      venue_ids: [],
      route: proposed.stops,
      locked_series: [
        { ordinal: 1, wins_a: 5, wins_b: 0 },
        { ordinal: 2, wins_a: 5, wins_b: 0 },
      ],
      generate_scores: false,
      seed: 'result',
      parent_stage_event_id: null,
      participant_a_id: null,
      participant_b_id: null,
      round: null,
      group_label: null,
      nickname: null,
      source_ref: null,
      notes: null,
    };
    const generated = generateTourRecord(
      brief,
      context.venues,
      context.gameDate,
      seededRandom(brief.seed),
    );
    assert.equal(generated.stops.filter((stop) => stop.scheduled_on === null).length, 9);
    const alola = original.regions.find((region) => region.name === 'Alola')!;
    for (const [scores, days] of [
      [
        [
          [5, 0],
          [5, 0],
        ],
        7,
      ],
      [
        [
          [4, 5],
          [5, 4],
          [5, 4],
        ],
        17,
      ],
      [
        [
          [5, 1],
          [4, 5],
          [5, 4],
        ],
        15,
      ],
    ] as const) {
      const record = generateTourRecord(
        {
          ...brief,
          host_region_id: alola.id,
          route: route(alola.id, 'anchors').stops,
          locked_series: scores.map(([wins_a, wins_b], index) => ({
            ordinal: index + 1,
            wins_a,
            wins_b,
          })),
        },
        original.venues,
        context.gameDate,
        seededRandom('dates'),
      );
      assert.equal(tourCalendar(record.tour.starts_on, record.series).length, days);
      assert.equal(record.stops[14].scheduled_on, days === 17 ? '2022-08-17' : null);
    }
    const city = context.venueCities.find(
      (city) => city.region_id === 1 && city.x_coordinate !== null && city.y_coordinate !== null,
    )!;
    assert(city);
    const venue = {
      key: 'reviewed-new',
      city_id: city.id,
      name: `${city.name} Reviewed Arena`,
      capacity: 42000,
    };
    const withNew = await proposeTourPath(database, {
      ...body,
      new_venues: [venue],
      locks: [{ ordinal: 1, stadium_id: null, venue_key: venue.key }],
    });
    const record = generateTourRecord(
      { ...brief, route: withNew.stops, new_venues: [venue] },
      context.venues,
      context.gameDate,
      seededRandom('new'),
    );
    const draft: TourDraft = {
      version: 1,
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      record,
      reigns: null,
      reign_links: [],
      new_venues: [venue],
    };
    const reviewed = await reviewTour(database, draft);
    assert(reviewed.canApply, JSON.stringify(reviewed.issues));
    const receipt = {
      draft: reviewed.draft,
      nonce: reviewed.nonce,
      token: reviewed.token,
      confirm: true,
    };
    await assert.rejects(() => applyTour(database, receipt), /Explicitly confirm/);
    const counts = await queryOne(
      database,
      'SELECT (SELECT COUNT(*) FROM stadium) venues,(SELECT COUNT(*) FROM tour) tours',
    );
    const originalRun = sqliteHelpers.runStatement;
    Object.defineProperty(sqliteHelpers, 'runStatement', {
      value: (...parameters: Parameters<typeof originalRun>) => {
        if (parameters[1].startsWith('INSERT INTO tour_stop'))
          throw new Error('injected venue rollback');
        return originalRun(...parameters);
      },
    });
    try {
      await assert.rejects(
        () => applyTour(database, { ...receipt, confirmNewVenues: true }),
        /injected venue rollback/,
      );
    } finally {
      Object.defineProperty(sqliteHelpers, 'runStatement', { value: originalRun });
    }
    assert.deepEqual(
      await queryOne(
        database,
        'SELECT (SELECT COUNT(*) FROM stadium) venues,(SELECT COUNT(*) FROM tour) tours',
      ),
      counts,
    );
    const fresh = { ...draft, snapshot: (await getTourContext(database, null)).snapshot };
    const final = await reviewTour(database, fresh);
    assert(final.canApply, JSON.stringify(final.issues));
    const applied = await applyTour(database, {
      draft: final.draft,
      nonce: final.nonce,
      token: final.token,
      confirm: true,
      confirmNewVenues: true,
    });
    const saved = (await getTourContext(database, applied.tourId)).draft!;
    assert.equal(saved.record.stops[0].venue_name, venue.name);
    assert(saved.record.stops[0].stadium_id! > 0);
    assert.deepEqual(
      saved.record.series.map((score) => [score.wins_a, score.wins_b]),
      [
        [5, 0],
        [5, 0],
      ],
    );
    assert.equal(
      (await queryOne<{ total: number }>(
        database,
        'SELECT COUNT(*) total FROM stadium WHERE name=?',
        [venue.name],
      ))!.total,
      1,
    );
    assert.deepEqual(
      await queryOne(
        database,
        'SELECT (SELECT COUNT(*) FROM trainer) trainers,(SELECT COUNT(*) FROM pokemon) pokemon',
      ),
      populationCounts,
    );
    await checkDatabaseIntegrity(database);
    assert.equal(await hash(file), beforeHash);
    console.log(
      JSON.stringify(
        {
          directory,
          regionalRoutes,
          preferenceSamples: 100,
          deterministic: true,
          locksAndAnchors: true,
          earlyStops: true,
          missingAndSmallPools: true,
          newVenueConfirmation: true,
          newVenueRollback: true,
          exactApply: true,
          sourceUnchanged: true,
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
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
