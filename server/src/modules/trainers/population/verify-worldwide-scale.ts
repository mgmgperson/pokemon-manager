import assert from 'assert/strict';
import { spawnSync, execFileSync } from 'child_process';
import { existsSync } from 'fs';
import { readFile, realpath, stat, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll, queryOne, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { transitionTrainerPeakSchema } from '../../../infrastructure/database/trainerPeakSchema';
import { createNewTrainerProposal, applyNewTrainerProposal, createRosterProposal, applyRosterProposal, calculateAge } from '../management/trainer-management.service';
import { findManagementTrainerState } from '../management/trainer-management.repository';
import { getNamesDatabase } from '../../../infrastructure/database/namesDatabase';
import { createPopulationProposal } from './trainer-population-cohort.service';
import { reviewPopulationProposal, applyPopulationProposal } from './trainer-population-review.service';
import { applyPopulationTierReview } from './trainer-population-tier-review.service';
import { nextPopulationTierId, validatePopulationRun } from './trainer-population-run.service';
import { readPopulationNamePools, readPopulationSource, readPopulationWorldFingerprint } from './trainer-population.repository';
import { preparePopulationNaming } from './trainer-population-naming';
import { planTrainerPopulationFromSource } from './trainer-population.service';
import { orderedPopulationJson } from './trainer-population.validation';
import type { PopulationTierApplication } from './trainer-population-tier-review.service';
import type { PopulationTierReview, WorldwidePopulationSettings } from './trainer-population-worldwide.types';
import type { PopulationTrainerProposal } from './trainer-population-proposal.types';
import type { PopulationApplyResult } from './trainer-population-review.types';

const TIERS = ['pwtr_3600_3800', 'pwtr_3400_3600', 'pwtr_3300_3400', 'pwtr_3200_3300', 'pwtr_3100_3200', 'pwtr_3000_3100'];
const COUNTS = [170, 899, 873, 1469, 2195, 3277];
type Row = Record<string, unknown>;
let assertions = 0;
function equal(actual: unknown, expected: unknown): void { assert.deepEqual(actual, expected); assertions += 1; }
function check(value: boolean): void { assert(value); assertions += 1; }
async function rejects(work: () => Promise<unknown>, pattern: RegExp): Promise<void> { await assert.rejects(work, pattern); assertions += 1; }
async function load<T>(file: string): Promise<T> { return JSON.parse(await readFile(file, 'utf8')) as T; }
async function save(file: string, value: unknown): Promise<void> { await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' }); }
function backup(source: string, target: string): void {
  assert(!existsSync(target), `Refuse existing fixture: ${target}`);
  execFileSync('/usr/bin/sqlite3', ['-readonly', source, `.backup '${target}'`]);
}
function quote(name: string): string { return `"${name.replace(/"/g, '""')}"`; }

async function prepare(directory: string): Promise<void> {
  backup(join(directory, 'master-copy.sqlite'), join(directory, 'world.sqlite'));
  const database = await openDatabase(join(directory, 'world.sqlite'));
  try {
    const source = await readPopulationSource(database);
    const naming = preparePopulationNaming(source, await readPopulationNamePools(await getNamesDatabase()));
    await runInTransaction(database, async () => {
      for (const correction of naming.corrections) {
        await runStatement(database, 'DELETE FROM region_name_frequency WHERE region_id = ? AND type = ?', [correction.regionId, correction.kind]);
        for (const row of correction.after) await runStatement(database,
          'INSERT INTO region_name_frequency (region_id, type, country, frequency) VALUES (?, ?, ?, ?)', [correction.regionId, correction.kind, row.country, row.frequency]);
      }
    });
    equal((await readPopulationSource(database)).trainers, source.trainers);
    equal(preparePopulationNaming(await readPopulationSource(database), await readPopulationNamePools(await getNamesDatabase())).issuesBefore, []);
    equal(await queryAll(database, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    await save(join(directory, 'preparation.json'), { assertions, corrections: naming.corrections, copyOnly: true });
  } finally { await closeDatabase(database); }
  backup(join(directory, 'world.sqlite'), join(directory, 'prepared-base.sqlite'));
}

async function compareStored(database: sqlite3.Database, trainers: PopulationTrainerProposal[], created: PopulationApplyResult['created']): Promise<void> {
  const first = Math.min(...created.map((record) => record.trainerId));
  const last = Math.max(...created.map((record) => record.trainerId));
  const byId = (rows: Row[]): Map<number, Row> => new Map(rows.map((row) => [Number(row.id), row]));
  const profiles = byId(await queryAll<Row>(database, 'SELECT * FROM trainer WHERE id BETWEEN ? AND ?', [first, last]));
  const homes = await queryAll<Row>(database, 'SELECT * FROM trainer_hometown WHERE trainer_id BETWEEN ? AND ?', [first, last]);
  const ratings = byId(await queryAll<Row>(database, 'SELECT * FROM rating WHERE trainer_id BETWEEN ? AND ?', [first, last]));
  const families = new Map<string, Map<number, Row>>();
  for (const table of ['format_rating', 'mental_rating', 'field_rating']) families.set(table, new Map((await queryAll<Row>(database,
    `SELECT f.* FROM ${table} f JOIN rating r ON r.id = f.rating_id WHERE r.trainer_id BETWEEN ? AND ?`, [first, last])).map((row) => [Number(row.rating_id), row])));
  const pokemon = byId(await queryAll<Row>(database, 'SELECT * FROM pokemon WHERE trainer_id BETWEEN ? AND ?', [first, last]));
  const byKey = new Map(trainers.map((trainer) => [trainer.key, trainer]));
  equal(profiles.size, created.length); equal(homes.length, created.length); equal(ratings.size, created.length);
  for (const record of created) {
    const trainer = byKey.get(record.key)!;
    check(!!trainer);
    const profile = profiles.get(record.trainerId)!;
    for (const [key, value] of Object.entries({ fname: trainer.profile.fname, lname: trainer.profile.lname, region_id: trainer.profile.regionId,
      birthdate: trainer.profile.birthdate, pwtr_rating: trainer.profile.pwtrRating, peak_rating: trainer.profile.peakRating,
      peak_rank: trainer.profile.peakRank, active_status: Number(trainer.profile.activeStatus) })) equal(profile[key], value);
    equal(homes.find((home) => home.trainer_id === record.trainerId)!.city_id, trainer.profile.hometownCityId);
    const general = ratings.get(record.ratingId)!;
    equal(general.trainer_id, record.trainerId); equal(general.year, trainer.ratingYear);
    for (const [key, value] of Object.entries(trainer.generalRatings)) equal(general[key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)], value);
    for (const [table, values] of [['format_rating', trainer.formatRatings], ['mental_rating', trainer.mentalRatings], ['field_rating', trainer.fieldRatings]] as const) {
      const family = families.get(table)!.get(record.ratingId)!;
      for (const [key, value] of Object.entries(values)) equal(family[key], value);
    }
    equal(record.pokemonIds.length, trainer.pokemon.length);
    for (const [index, id] of record.pokemonIds.entries()) {
      const expected = trainer.pokemon[index]; const row = pokemon.get(id)!;
      for (const [key, value] of Object.entries({ trainer_id: record.trainerId, ot_id: record.trainerId, species_id: expected.speciesId,
        pokemon_id: expected.pokemonId, level: expected.level, is_mega: Number(expected.isMega), is_gigantamax: Number(expected.isGigantamax) })) equal(row[key], value);
      for (const [key, value] of Object.entries(expected.details)) equal(row[key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)], typeof value === 'boolean' ? Number(value) : value);
    }
  }
}

async function audit(directory: string, index: number): Promise<void> {
  const database = await openDatabase(join(directory, 'world.sqlite'), sqlite3.OPEN_READONLY);
  const baseline = await openDatabase(join(directory, 'prepared-base.sqlite'), sqlite3.OPEN_READONLY);
  try {
    const review = await load<PopulationTierReview>(join(directory, `tier-${index}-review.json`));
    const application = await load<PopulationTierApplication>(join(directory, `tier-${index}-application.json`));
    equal(application.receipt.created.length, COUNTS[index]);
    const validated = await validatePopulationRun(database, application);
    equal(validated.run.applications.length, index + 1);
    equal(nextPopulationTierId(validated.run), TIERS[index + 1] ?? null);
    equal(validated.plan.tiers.map((tier) => tier.additionTarget), COUNTS);
    await compareStored(database, review.proposal.trainers, application.receipt.created);
    const mutable = ['trainer', 'trainer_hometown', 'rating', 'format_rating', 'mental_rating', 'field_rating', 'pokemon'];
    const schema = await queryAll<{ type: string; name: string; sql: string | null }>(baseline, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name');
    equal(await queryAll(database, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name'), schema);
    for (const table of schema.filter((entry) => entry.type === 'table')) {
      const original = await queryAll<Row>(baseline, `SELECT * FROM ${quote(table.name)}`);
      if (mutable.includes(table.name)) {
        const maximum = original.reduce((maximum, row) => Math.max(maximum, Number(row.id)), 0);
        equal((await queryAll<Row>(database, `SELECT * FROM ${quote(table.name)} WHERE id <= ?`, [maximum])).map(orderedPopulationJson).sort(), original.map(orderedPopulationJson).sort());
      } else if (table.name === 'sqlite_sequence') {
        const rows = await queryAll<Row>(database, 'SELECT * FROM sqlite_sequence');
        for (const row of original.filter((row) => !mutable.includes(String(row.name)))) equal(rows.find((candidate) => candidate.name === row.name), row);
        for (const row of rows.filter((row) => mutable.includes(String(row.name)))) {
          const maximum = await queryOne<{ maximum: number }>(database, `SELECT MAX(id) AS maximum FROM ${quote(String(row.name))}`);
          equal(row.seq, maximum!.maximum);
        }
      } else equal((await queryAll<Row>(database, `SELECT * FROM ${quote(table.name)}`)).map(orderedPopulationJson).sort(), original.map(orderedPopulationJson).sort());
    }
    const elite = 'SELECT id, pwtr_rating FROM trainer WHERE active_status = 1 ORDER BY pwtr_rating DESC, id LIMIT 200';
    equal(await queryAll(database, elite), await queryAll(baseline, elite));
    equal(await queryAll(database, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    const counts = await queryOne<{ active: number; inactive: number }>(database, 'SELECT SUM(active_status = 1) AS active, SUM(active_status = 0) AS inactive FROM trainer');
    equal(counts!.active, 1063 + COUNTS.slice(0, index + 1).reduce((sum, count) => sum + count, 0));
    equal(counts!.inactive, 603);
    if (index === 5) {
      const ageRows = await queryAll<{ age: number; count: number }>(database, `SELECT
        CAST(strftime('%Y', '2036-08-01') AS INTEGER) - CAST(strftime('%Y', birthdate) AS INTEGER)
        - (strftime('%m-%d', '2036-08-01') < strftime('%m-%d', birthdate)) AS age, COUNT(*) AS count
        FROM trainer WHERE active_status = 1 AND pwtr_rating >= 3000 GROUP BY age`);
      equal([[12, 17], [18, 24], [25, 34], [35, 44], [45, 54], [55, 80]].map(([minimum, maximum]) => ageRows
        .filter((row) => row.age >= minimum && row.age <= maximum).reduce((sum, row) => sum + row.count, 0)), [995, 2486, 2984, 1989, 995, 497]);
      equal(counts!.active, 9946);
      for (const region of validated.plan.regionalTargets) equal((await queryOne<{ count: number }>(database,
        'SELECT COUNT(*) AS count FROM trainer WHERE active_status = 1 AND pwtr_rating >= 3000 AND region_id = ?', [region.regionId]))!.count, region.projectedActiveInCoverage);
    }
    await save(join(directory, `audit-${index}.json`), { assertions, tier: TIERS[index], counts, priorRowsTablesSchemaSequencesElitePreserved: true, exactRecordsChecked: true });
  } finally { await closeDatabase(database); await closeDatabase(baseline); }
}

async function rollbackLargest(directory: string): Promise<void> {
  const database = await openDatabase(join(directory, 'world.sqlite'));
  const baseline = await openDatabase(join(directory, 'backup-5.sqlite'), sqlite3.OPEN_READONLY);
  try {
    const review = await load<PopulationTierReview>(join(directory, 'tier-5-review.json'));
    equal(review.proposal.trainers.length, 3277);
    const before = await readPopulationWorldFingerprint(database);
    const count = (await queryOne<{ count: number }>(database, 'SELECT COUNT(*) AS count FROM trainer'))!.count;
    await runStatement(database, `CREATE TEMP TRIGGER scale_late_failure BEFORE INSERT ON pokemon
      WHEN (SELECT COUNT(*) FROM trainer) >= ${count + 3277}
      BEGIN SELECT RAISE(ABORT, 'largest-tier late SQL failure'); END`);
    await rejects(() => applyPopulationTierReview(database, review, baseline), /largest-tier late SQL failure/);
    equal(await readPopulationWorldFingerprint(database), before);
    await runStatement(database, 'DROP TRIGGER scale_late_failure');
    await rejects(() => applyPopulationTierReview(database, review, baseline, async (evidence) => {
      await save(join(directory, 'uncommitted-evidence.json'), evidence);
      throw new Error('largest-tier evidence failure');
    }), /largest-tier evidence failure/);
    equal(await readPopulationWorldFingerprint(database), before);
    const uncommitted = await load<unknown>(join(directory, 'uncommitted-evidence.json'));
    await rejects(() => validatePopulationRun(database, uncommitted), /stale/);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    await save(join(directory, 'largest-rollback.json'), { assertions, trainers: 3277, lateSqlRollback: true, evidenceRollback: true,
      validButUncommittedEvidenceRejected: true, fingerprint: before });
  } finally { await closeDatabase(database); await closeDatabase(baseline); }
}

async function regressions(directory: string): Promise<void> {
  const source = join(directory, 'prepared-base.sqlite');
  const settings = await load<WorldwidePopulationSettings>(join(directory, 'settings.json'));
  const { generationPreferenceChance: _worldwideOnly, ...pokemon } = settings.pokemon;
  const slots = { legendary: { chancePercent: 100, count: 1 }, mythical: { chancePercent: 100, count: 1 },
    mega: { chancePercent: 100, count: 1 }, gmax: { chancePercent: 100, count: 1 } };
  const preferences = { ...pokemon, generations: [], rosterSize: { minimum: 8, maximum: 8 }, specialOwnership: slots };
  backup(source, join(directory, 'regression.sqlite'));
  const database = await openDatabase(join(directory, 'regression.sqlite'));
  try {
    const initial = await readPopulationSource(database);
    const plan = planTrainerPopulationFromSource(initial, { ...settings.planning, batch: { regionId: 1, count: 2 } });
    const active = await createPopulationProposal(database, { snapshot: plan.inspection.snapshot, planning: plan.settings, ageRatingBias: 0.4,
      nameGender: 'random', pokemon: preferences });
    const activeReview = await reviewPopulationProposal(database, active);
    const applied = await applyPopulationProposal(database, { proposal: activeReview.proposal, reviewToken: activeReview.reviewToken });
    equal(applied.created.length, 2); await compareStored(database, activeReview.proposal.trainers, applied.created);
    for (const trainer of activeReview.proposal.trainers) for (const kind of ['legendary', 'mythical', 'mega', 'gmax'] as const) equal(trainer.specialOwnership[kind], 1);
    const inactiveBrief = { cohort: 'inactive', battleCounters: 'unrecorded-zero', snapshot: planTrainerPopulationFromSource(await readPopulationSource(database)).inspection.snapshot,
      batch: { regionId: 1, count: 2 }, ageRange: { minimum: 50, maximum: 70 }, peakAbility: { minimum: 60, maximum: 80 },
      declinePoints: { minimum: 5, maximum: 15 }, peakYear: null, nameGender: 'random', pokemon: preferences };
    await rejects(() => createPopulationProposal(database, inactiveBrief), /optional trainer peak-estimate upgrade/);
    backup(join(directory, 'regression.sqlite'), join(directory, 'regression-v1-backup.sqlite'));
    const schemaBackup = await openDatabase(join(directory, 'regression-v1-backup.sqlite'), sqlite3.OPEN_READONLY);
    try { await transitionTrainerPeakSchema(database, schemaBackup); } finally { await closeDatabase(schemaBackup); }
    for (const peakYear of [null, { minimum: 2006, maximum: 2035 }]) {
      const snapshot = planTrainerPopulationFromSource(await readPopulationSource(database)).inspection.snapshot;
      const proposal = await createPopulationProposal(database, { ...inactiveBrief, snapshot, peakYear });
      const review = await reviewPopulationProposal(database, proposal);
      const receipt = await applyPopulationProposal(database, { proposal: review.proposal, reviewToken: review.reviewToken });
      await compareStored(database, review.proposal.trainers, receipt.created);
      for (const trainer of review.proposal.trainers) {
        equal(trainer.profile.pwtrRating, null); equal(trainer.profile.peakRating, null); equal(trainer.profile.peakRank, null);
        check(trainer.generalRatings.overallRating <= trainer.profile.estimatedPeakAbility!);
        equal(trainer.profile.estimatedPeakAbilityYear === null, peakYear === null);
        for (const member of trainer.pokemon) for (const value of [member.details.battlesWon, member.details.battlesLost, member.details.kills, member.details.deaths]) equal(value, 0);
      }
    }
    const home = initial.cities.find((city) => city.region_id === 1)!;
    const proposal = await createNewTrainerProposal(database, { regionId: 1, hometownCityId: home.id, ageRange: { minimum: 28, maximum: 28 },
      pwtrRange: { minimum: 3400, maximum: 3400 }, activeStatus: true, includeRatings: true });
    equal(calculateAge(new Date(`${proposal.profile.birthdate}T00:00:00.000Z`), new Date('2036-08-01T00:00:00.000Z')), 28);
    const trainerId = await applyNewTrainerProposal(database, { profile: proposal.profile, rating: proposal.rating! });
    equal((await findManagementTrainerState(database, trainerId))!.trainer.fname, proposal.profile.fname);
    const roster = await createRosterProposal(database, trainerId, { pokemonCount: 6, typeIds: [], generations: [1] });
    equal(await applyRosterProposal(database, trainerId, { pokemon: roster.pokemon }), 6);
    const additional = await createRosterProposal(database, trainerId, { pokemonCount: 2, typeIds: [], generations: [] });
    equal(additional.existingPokemonCount, 6);
    check(additional.pokemon.every((pokemon) => !roster.pokemon.some((original) => original.speciesId === pokemon.speciesId)));
    equal(await applyRosterProposal(database, trainerId, { pokemon: additional.pokemon }), 2);
    equal((await findManagementTrainerState(database, trainerId))!.existingPokemonCount, 8);
    equal(await queryAll(database, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    await save(join(directory, 'regressions.json'), { assertions, activeV1: true, inactiveV1Gated: true, inactiveV2UnknownAndKnownPeakYear: true,
      forcedAllSpecialSlots: true, inactiveCountersUnrecorded: true, singleTrainerCreateRosterEnrichment: true, schemaTransitionCopyOnly: true });
  } finally { await closeDatabase(database); }
}

async function flow(directory: string): Promise<void> {
  const bin = resolve(__dirname, '../../../bin');
  const metrics: unknown[] = [];
  const run = async (name: string, script: string, args: string[], stdoutFile?: string): Promise<void> => {
    process.stdout.write(`Starting ${name}\n`);
    const measurement = join(directory, `${name}.metrics.json`);
    const child = spawnSync(process.execPath, ['--require', join(__dirname, 'verify-scale-metrics.js'), script, ...args], {
      env: { ...process.env, POKEMON_SCALE_METRICS: measurement }, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    });
    await writeFile(join(directory, `${name}.log`), child.stderr || '', { flag: 'wx' });
    const observation: Record<string, unknown> = existsSync(measurement) ? await load<Record<string, unknown>>(measurement) : { exitCode: child.status, signal: child.signal };
    metrics.push({ name, ...observation });
    await writeFile(join(directory, 'measurements.json'), `${JSON.stringify(metrics, null, 2)}\n`);
    if (child.status !== 0) throw new Error(`${name} failed (status ${child.status}, signal ${child.signal}): ${child.stderr.slice(-3000)}`);
    if (stdoutFile) await writeFile(stdoutFile, child.stdout, { flag: 'wx' });
    process.stdout.write(`Completed ${name}: ${JSON.stringify(observation)}\n`);
  };
  const worker = (name: string, action: string, args: string[] = []): Promise<void> => run(name, __filename, [action, directory, ...args]);
  await worker('prepare', 'prepare');
  await run('plan', join(bin, 'plan-trainer-population.js'), ['--mode', 'worldwide', '--database', join(directory, 'world.sqlite'),
    '--names', resolve(bin, '../../../database/names.sqlite'), '--settings', join(directory, 'settings.json')], join(directory, 'plan.json'));
  const plan = await load<{ tiers: Array<{ id: string; additionTarget: number }> }>(join(directory, 'plan.json'));
  equal(plan.tiers.map((tier) => tier.additionTarget), COUNTS);
  let input = join(directory, 'plan.json');
  for (let index = 0; index < TIERS.length; index += 1) {
    const proposal = join(directory, `tier-${index}-proposal.json`);
    const review = join(directory, `tier-${index}-review.json`);
    const application = join(directory, `tier-${index}-application.json`);
    await run(`propose-${index}`, join(bin, 'populate-region-trainers.js'), ['propose-tier', '--database', join(directory, 'world.sqlite'), '--plan', input, '--tier', TIERS[index], '--output', proposal]);
    await run(`review-${index}`, join(bin, 'populate-region-trainers.js'), ['review-tier', '--database', join(directory, 'world.sqlite'), '--proposal', proposal, '--output', review]);
    backup(join(directory, 'world.sqlite'), join(directory, `backup-${index}.sqlite`));
    if (index === 5) await worker('largest-rollback', 'rollback');
    await run(`apply-${index}`, join(bin, 'populate-region-trainers.js'), ['apply-tier', '--database', join(directory, 'world.sqlite'), '--review', review,
      '--backup', join(directory, `backup-${index}.sqlite`), '--output', application]);
    await worker(`audit-${index}`, 'audit', [String(index)]);
    input = application;
    await save(join(directory, `sizes-${index}.json`), { tier: TIERS[index], trainers: COUNTS[index],
      proposalBytes: (await stat(proposal)).size, reviewBytes: (await stat(review)).size, receiptBytes: (await stat(application)).size,
      markdownBytes: (await stat(review.replace(/\.json$/, '.md'))).size, csvBytes: (await stat(review.replace(/\.json$/, '.csv'))).size });
  }
  await worker('regressions', 'regressions');
  await save(join(directory, 'completed.json'), { status: 'complete', plannedAdditions: 8883, finalActive: 9946, largestTier: 3277, originalRowsTablesSchemaPreserved: true,
    measurements: metrics, audits: await Promise.all(TIERS.map((_, index) => load(join(directory, `audit-${index}.json`)))),
    rollback: await load(join(directory, 'largest-rollback.json')), regressions: await load(join(directory, 'regressions.json')) });
}

async function main(): Promise<void> {
  const [action, argument, index] = process.argv.slice(2);
  const directory = await realpath(argument);
  if (!/^\/private\/tmp\/pokemon-worldwide-scale\.[A-Za-z0-9]+$/.test(directory)) throw new Error('Use a fresh explicit disposable pokemon-worldwide-scale directory');
  if (action === 'prepare') await prepare(directory);
  else if (action === 'audit') await audit(directory, Number(index));
  else if (action === 'rollback') await rollbackLargest(directory);
  else if (action === 'regressions') await regressions(directory);
  else if (action === 'flow') await flow(directory);
  else throw new Error('Choose flow, prepare, audit, rollback or regressions');
}

main().catch((error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : 'Scale verification failed'}\n`); process.exitCode = 1; });
