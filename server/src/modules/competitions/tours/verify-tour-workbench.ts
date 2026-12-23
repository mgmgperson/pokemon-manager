import assert from 'assert/strict';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import sqlite3 from 'sqlite3';
import { openDatabase, closeDatabase } from '../../../infrastructure/database/sqlite';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateTourRecord } from '../../../generators/tours/tourResults';
import { rerollTourBattles } from '../../../generators/tours/tourBattleReroll';
import { readTourState, type TourState } from './tour.repository';
import { getTourContext, proposeTourBattleReroll, listTours } from './tour.service';
import { buildTourMatchupPage, proposeTourMatchups, type TourMatchupInput } from './tour-matchups';
import type { TourBrief, TourDraft } from './tour.validation';

async function main(): Promise<void> {
  assert.equal(process.argv[2], '--database');
  assert.equal(process.argv.length, 4);
  const file = resolve(process.argv[3]);
  const hash = async (): Promise<string> =>
    createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
  const before = await hash(),
    database = await openDatabase(file, sqlite3.OPEN_READONLY);
  try {
    const original = await readTourState(database, null),
      context = await getTourContext(database, null);
    const fixture: TourState = {
      ...original,
      title: {
        ...original.title,
        trainers: [
          { id: 1, name: 'Dated Holder', birthdate: '1980-01-01', active: true },
          { id: 2, name: 'Past Competitor', birthdate: '1990-12-01', active: true },
          { id: 3, name: 'Reviewed Winner', birthdate: null, active: true },
          { id: 4, name: 'Not Yet Born', birthdate: '2030-01-01', active: true },
          { id: 5, name: 'No Participation', birthdate: '1980-01-01', active: true },
        ],
        scopes: [
          { id: 101, kind: 'champion', region_id: 1, history_adopted: 0 },
          { id: 102, kind: 'elite_four', region_id: 1, history_adopted: 0 },
        ],
        reigns: [
          {
            id: 1,
            scope_id: 101,
            trainer_id: 1,
            starts_on: '2020-01-01',
            ends_on: null,
            acquisition_tour_id: null,
            ending_tour_id: null,
            source_ref: null,
            notes: null,
          },
          {
            id: 2,
            scope_id: 102,
            trainer_id: 2,
            starts_on: '2020-01-01',
            ends_on: null,
            acquisition_tour_id: null,
            ending_tour_id: null,
            source_ref: null,
            notes: null,
          },
        ],
      },
    };
    const input: TourMatchupInput = {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: null,
      as_of: '2020-06-01',
      region_id: 1,
      scope: { kind: 'champion', region_id: 1 },
      incumbent_id: null,
      seed: 'suggestions',
      page: 1,
      pageSize: 10,
      confirmWinnerContext: true,
      reviewed_winners: [
        { trainer_id: 3, region_id: 1, won_on: '2020-05-01', source_ref: 'Reviewed source' },
      ],
    };
    const evidence = [
      {
        trainer_id: 4,
        region_id: 1,
        on_date: '2019-01-01',
        description: 'Bad pre-birth record',
        winner: 0,
      },
    ];
    const page = buildTourMatchupPage(fixture, input, evidence, seededRandom(input.seed));
    assert.deepEqual(
      page.incumbents.map((trainer) => trainer.id),
      [1],
    );
    assert.deepEqual(page.candidates.map((trainer) => trainer.id).sort(), [2]);
    assert.equal(page.candidates.find((trainer) => trainer.id === 2)!.age, 29);
    const e4 = buildTourMatchupPage(
      fixture,
      { ...input, scope: { kind: 'elite_four', region_id: 1 } },
      evidence,
      seededRandom(input.seed),
    );
    assert.deepEqual(
      e4.candidates.map((trainer) => trainer.id),
      [3],
    );
    assert.equal(e4.candidates[0].age, null);
    const first = buildTourMatchupPage(
      fixture,
      { ...input, scope: null, incumbent_id: 1, pageSize: 1 },
      evidence,
      seededRandom(input.seed),
    );
    const second = buildTourMatchupPage(
      fixture,
      { ...input, scope: null, incumbent_id: 1, pageSize: 1, page: 2 },
      evidence,
      seededRandom(input.seed),
    );
    assert.equal(first.total, 2);
    assert.notEqual(first.candidates[0].id, second.candidates[0].id);
    assert.equal(
      buildTourMatchupPage(
        fixture,
        { ...input, as_of: '2019-01-01', reviewed_winners: [] },
        [],
        seededRandom('old'),
      ).incumbents.length,
      0,
    );
    assert.throws(
      () =>
        buildTourMatchupPage(
          fixture,
          { ...input, confirmWinnerContext: false },
          [],
          seededRandom('bad'),
        ),
      /Confirm/,
    );
    assert.throws(
      () =>
        buildTourMatchupPage(fixture, { ...input, as_of: '2040-01-01' }, [], seededRandom('bad')),
      /save clock/,
    );
    const serviceInput = { ...input, scope: null, reviewed_winners: [] };
    const service = await proposeTourMatchups(database, serviceInput);
    assert.equal(service.total, 0);
    await assert.rejects(
      () => proposeTourMatchups(database, { ...serviceInput, snapshot: '0'.repeat(64) }),
      /context changed/,
    );
    assert.throws(() => proposeTourMatchups(database, { ...serviceInput, page: 0 }));
    const people = original.title.trainers
      .filter((trainer) => trainer.birthdate !== null && trainer.birthdate < '1990-01-01')
      .slice(0, 2);
    const sourced = await proposeTourMatchups(database, {
      ...serviceInput,
      reviewed_winners: [
        {
          trainer_id: people[1].id,
          region_id: 1,
          won_on: '2019-12-01',
          source_ref: 'Author fixture',
        },
      ],
    });
    assert.equal(sourced.candidates[0].id, people[1].id);
    const brief: TourBrief = {
      trainer_a_id: people[0].id,
      trainer_b_id: people[1].id,
      host_region_id: 1,
      purpose: 'friendly',
      contested_scope: null,
      winner_id: people[0].id,
      relative_strength: 'even',
      favored_trainer_id: null,
      year: 2020,
      month: 6,
      starts_on: '2020-06-01',
      venue_ids: context.venues
        .filter((venue) => venue.region_id === 1)
        .slice(0, 15)
        .map((venue) => venue.id),
      locked_series: [
        { ordinal: 1, wins_a: 5, wins_b: 3 },
        { ordinal: 2, wins_a: 5, wins_b: 4 },
      ],
      generate_scores: true,
      seed: 'fixture',
      parent_stage_event_id: null,
      participant_a_id: null,
      participant_b_id: null,
      round: null,
      group_label: null,
      nickname: null,
      source_ref: 'Authored metadata',
      notes: 'Keep this',
    };
    const record = generateTourRecord(
      brief,
      context.venues,
      context.gameDate,
      seededRandom(brief.seed),
    );
    record.battles[0].source = 'authored';
    const locked = record.battles[0];
    const updated = rerollTourBattles(record, ['1:1'], false, seededRandom('reroll'));
    assert.deepEqual(updated.battles[0], locked);
    assert.deepEqual(updated.tour, record.tour);
    assert.deepEqual(updated.series, record.series);
    assert.deepEqual(updated.stops, record.stops);
    assert.deepEqual(updated, rerollTourBattles(record, ['1:1'], false, seededRandom('reroll')));
    const partial = { ...record, battles: record.battles.slice(0, 1) };
    assert.equal(
      rerollTourBattles(partial, ['1:1'], true, seededRandom('fill')).battles.length,
      17,
    );
    assert.throws(
      () => rerollTourBattles(record, ['3:9'], false, seededRandom('bad')),
      /missing locked/,
    );
    const draft: TourDraft = {
      version: 1,
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      record,
      reigns: null,
      reign_links: [],
    };
    const proposal = await proposeTourBattleReroll(database, {
      draft,
      seed: 'service-reroll',
      locked: ['1:1'],
      scores: true,
    });
    assert.deepEqual(proposal.record.battles[0], locked);
    assert.deepEqual(proposal.record.tour, record.tour);
    assert.equal(
      (
        await listTours(database, {
          page: 1,
          pageSize: 10,
          regionId: 1,
          purpose: 'friendly',
          kind: 'champion',
        })
      ).total,
      0,
    );
    assert.equal(await hash(), before);
    console.log(
      JSON.stringify(
        {
          matchupEvidence: true,
          datedIncumbents: true,
          noLegacyBackProjection: true,
          ageAtLookup: true,
          unknownAge: true,
          pagination: true,
          staleAndInvalidRejected: true,
          sourceWinnerContext: true,
          lockedBattleReroll: true,
          partialFill: true,
          metadataDatesVenuesPreserved: true,
          readOnlyServiceChecks: true,
          sourceUnchanged: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await closeDatabase(database);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
