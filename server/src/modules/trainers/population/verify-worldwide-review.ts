import assert from 'assert/strict';
import { execFileSync } from 'child_process';
import { readFile, realpath, writeFile } from 'fs/promises';
import { join } from 'path';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { calculatePokemonStats } from '../../../generators/pokemonSetGenerator';
import { inspectTrainerPopulation, planTrainerPopulationFromSource } from './trainer-population.service';
import { createPopulationTierProposal } from './trainer-population-tier.service';
import { applyPopulationTierReview, parsePopulationTierReview, reviewPopulationTier, retargetPopulationTierReview, rerollPopulationTierTrainer } from './trainer-population-tier-review.service';
import { renderPopulationTierReports } from './trainer-population-tier-report';
import { nextPopulationTierId, validatePopulationRun } from './trainer-population-run.service';
import { readPopulationSource, readPopulationWorldFingerprint, readPopulationCreatedFingerprint } from './trainer-population.repository';
import { orderedPopulationJson } from './trainer-population.validation';
import { createActivePopulationProposal } from './trainer-population-proposal.service';
import { reviewPopulationProposal, applyPopulationProposal } from './trainer-population-review.service';
import type { PopulationTierReview } from './trainer-population-worldwide.types';

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
type Row = Record<string, unknown>;

async function main(): Promise<void> {
  const [directoryArgument, reviewArgument, ...extra] = process.argv.slice(2);
  if (!directoryArgument || !reviewArgument || extra.length) throw new Error('Usage: verify-worldwide-review.ts <disposable-directory> <source-copy-review.json>');
  const directory = await realpath(directoryArgument);
  if (!/^\/private\/tmp\/pokemon-worldwide-review\.[a-zA-Z0-9]+$/.test(directory)) throw new Error('Use an explicit disposable /private/tmp/pokemon-worldwide-review.* directory');
  const sourceReview = parsePopulationTierReview(JSON.parse(await readFile(reviewArgument, 'utf8')) as unknown);
  const baselineFile = sourceReview.target.databaseFile;
  if (!baselineFile.startsWith('/private/tmp/pokemon-worldwide-generation.')) throw new Error('Source review must be copy-only verification evidence');
  let checks = 0;
  const equal = (actual: unknown, expected: unknown): void => { assert.deepEqual(actual, expected); checks += 1; };
  const check = (value: boolean): void => { assert(value); checks += 1; };
  const rejects = async (work: () => Promise<unknown>, pattern: RegExp): Promise<void> => { await assert.rejects(work, pattern); checks += 1; };
  const copy = async (name: string): Promise<sqlite3.Database> => {
    const file = join(directory, `${name}.sqlite`);
    execFileSync('/usr/bin/sqlite3', ['-readonly', baselineFile, `.backup '${file}'`]);
    return openDatabase(file, sqlite3.OPEN_READWRITE);
  };
  const target = await copy('service-target');
  const backup = await copy('service-backup');
  const stale = await copy('service-stale');
  try {
    const baseline = await readPopulationWorldFingerprint(target);
    const source = await readPopulationSource(target);
    const originalElite = (await inspectTrainerPopulation(target)).protection;
    const review = await retargetPopulationTierReview(target, sourceReview);
    equal(review.proposal.trainers, sourceReview.proposal.trainers);
    equal(review.proposal.exposures, sourceReview.proposal.exposures);
    equal(review.proposal.plan, sourceReview.proposal.plan);
    check(review.reviewToken !== sourceReview.reviewToken);
    equal(review.target.databaseFile, join(directory, 'service-target.sqlite'));
    const report = renderPopulationTierReports(review, 'service-review.json');
    equal(report, renderPopulationTierReports(review, 'service-review.json'));
    check(report.markdown.includes('170 trainers / 2279 Pokemon'));
    equal(report.csv.trim().split('\r\n').length, 171);
    check(report.markdown.includes('0** in this accepted review'));
    equal((await reviewPopulationTier(target, review.proposal)).reviewToken, review.reviewToken);
    await rejects(() => applyPopulationTierReview(target, sourceReview, backup), /another target|changed/);
    await rejects(() => applyPopulationTierReview(target, {}, backup), /review is required/);
    await rejects(() => applyPopulationTierReview(target, review, target), /separate, verified backup/);
    const editedToken = clone(review); editedToken.proposal.trainers[0].generalRatings.typingRating += 1;
    await rejects(() => applyPopulationTierReview(target, editedToken, backup), /changed after review/);
    check((await reviewPopulationTier(target, editedToken)).reviewToken !== review.reviewToken);
    const partial = clone(review.proposal); partial.trainers.pop();
    await rejects(() => reviewPopulationTier(target, partial), /exactly fill/);
    const skipped = clone(review.proposal); skipped.tierId = skipped.plan.tiers[1].id;
    await rejects(() => reviewPopulationTier(target, skipped), /next unconsumed/);
    const edited = clone(review.proposal);
    edited.trainers[0].generalRatings.overallRating = Math.max(1, edited.trainers[0].generalRatings.overallRating - 1);
    edited.trainers[0].pokemon[0].level = 60;
    edited.trainers[0].pokemon[0].details.levelMetAt = Math.min(60, edited.trainers[0].pokemon[0].details.levelMetAt);
    const refreshed = await reviewPopulationTier(target, edited);
    check(refreshed.reviewToken !== review.reviewToken);
    equal(refreshed.proposal.trainers[0].ratingBasis, refreshed.proposal.trainers[0].generalRatings);
    const mon = refreshed.proposal.trainers[0].pokemon[0];
    const stats = calculatePokemonStats(mon.pokemonId, mon.level, mon.details);
    for (const [key, value] of Object.entries(stats)) equal(mon.details[key as keyof typeof stats], value);
    equal((await reviewPopulationTier(target, refreshed.proposal)).reviewToken, refreshed.reviewToken);
    for (const section of ['ratings', 'roster', 'trainer'] as const) {
      const rerolled = await rerollPopulationTierTrainer(target, review, review.proposal.trainers[0].key, section);
      equal(rerolled.proposal.trainers.slice(1), review.proposal.trainers.slice(1));
      equal(rerolled.proposal.trainers[0].ageBand, review.proposal.trainers[0].ageBand);
      equal(rerolled.proposal.trainers[0].ratingBandId, review.proposal.trainers[0].ratingBandId);
      check(rerolled.reviewToken !== review.reviewToken);
    }
    await rejects(() => rerollPopulationTierTrainer(target, review, 'wrong-key', 'trainer'), /not in this tier/);
    equal(await readPopulationWorldFingerprint(target), baseline);
    const staleReview = await retargetPopulationTierReview(stale, sourceReview);
    await runStatement(stale, 'UPDATE rating SET typing_rating = typing_rating + 1 WHERE id = (SELECT MIN(id) FROM rating)');
    await rejects(() => reviewPopulationTier(stale, staleReview.proposal), /stale/);
    await rejects(() => applyPopulationTierReview(stale, staleReview, backup), /stale/);
    await rejects(() => retargetPopulationTierReview(stale, sourceReview), /not full-world equivalent/);
    await rejects(() => applyPopulationTierReview(target, review, stale), /verified backup/);
    // Fail on the final trainer's first Pokemon after all earlier related rows were written.
    await runStatement(target, `CREATE TEMP TRIGGER stage3_late_failure BEFORE INSERT ON pokemon
      WHEN (SELECT COUNT(*) FROM trainer) >= ${source.trainers.length + review.proposal.trainers.length}
      BEGIN SELECT RAISE(ABORT, 'forced late tier failure'); END`);
    await rejects(() => applyPopulationTierReview(target, review, backup), /forced late tier failure/);
    equal(await readPopulationWorldFingerprint(target), baseline);
    await runStatement(target, 'DROP TRIGGER stage3_late_failure');
    await rejects(() => applyPopulationTierReview(target, review, backup, async () => { throw new Error('forced evidence write failure'); }), /forced evidence write failure/);
    equal(await readPopulationWorldFingerprint(target), baseline);
    const schema = await queryAll<{ type: string; name: string; sql: string | null }>(target, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name');
    const originalTables = new Map<string, Row[]>();
    for (const table of schema.filter((table) => table.type === 'table')) {
      originalTables.set(table.name, await queryAll<Row>(target, `SELECT * FROM "${table.name.replace(/"/g, '""')}"`));
    }
    const application = await applyPopulationTierReview(target, review, backup);
    equal(application.receipt.created.length, 170);
    equal(application.receipt.beforeFingerprint, baseline);
    const progressed = await validatePopulationRun(target, application);
    equal(nextPopulationTierId(progressed.run), 'pwtr_3400_3600');
    equal(progressed.plan.tiers, review.proposal.plan.tiers);
    equal((await inspectTrainerPopulation(target)).protection, originalElite);
    const trainerIds = new Set(application.receipt.created.map((created) => created.trainerId));
    const ratingIds = new Set(application.receipt.created.map((created) => created.ratingId));
    const pokemonIds = new Set(application.receipt.created.flatMap((created) => created.pokemonIds));
    const mutated = ['trainer', 'trainer_hometown', 'rating', 'format_rating', 'mental_rating', 'field_rating', 'pokemon'];
    for (const [table, original] of originalTables) {
      const rows = await queryAll<Row>(target, `SELECT * FROM "${table.replace(/"/g, '""')}"`);
      if (table === 'sqlite_sequence') {
        for (const row of original.filter((row) => !mutated.includes(String(row.name)))) equal(rows.find((current) => current.name === row.name), row);
      } else {
        const retained = !mutated.includes(table) ? rows : rows.filter((row) => table === 'trainer' ? !trainerIds.has(Number(row.id))
          : table === 'trainer_hometown' ? !trainerIds.has(Number(row.trainer_id)) : table === 'rating' ? !ratingIds.has(Number(row.id))
            : table === 'pokemon' ? !pokemonIds.has(Number(row.id)) : !ratingIds.has(Number(row.rating_id)));
        equal(retained.map(orderedPopulationJson).sort(), original.map(orderedPopulationJson).sort());
      }
    }
    equal(await queryAll(target, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name'), schema);
    for (const created of application.receipt.created) {
      const trainer = review.proposal.trainers.find((trainer) => trainer.key === created.key)!;
      const row = (await queryOne<Row>(target, 'SELECT * FROM trainer WHERE id = ?', [created.trainerId]))!;
      for (const [key, value] of Object.entries({ fname: trainer.profile.fname, lname: trainer.profile.lname, region_id: trainer.profile.regionId,
        birthdate: trainer.profile.birthdate, pwtr_rating: trainer.profile.pwtrRating, peak_rating: trainer.profile.peakRating,
        peak_rank: trainer.profile.peakRank, active_status: 1 })) equal(row[key], value);
      equal((await queryOne<{ city_id: number }>(target, 'SELECT city_id FROM trainer_hometown WHERE trainer_id = ?', [created.trainerId]))!.city_id, trainer.profile.hometownCityId);
      const rating = (await queryOne<Row>(target, 'SELECT * FROM rating WHERE id = ?', [created.ratingId]))!;
      equal(rating.trainer_id, created.trainerId); equal(rating.year, trainer.ratingYear);
      for (const [key, value] of Object.entries(trainer.generalRatings)) equal(rating[key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)], value);
      for (const [table, family] of [['format_rating', trainer.formatRatings], ['mental_rating', trainer.mentalRatings], ['field_rating', trainer.fieldRatings]] as const) {
        const saved = (await queryOne<Row>(target, `SELECT * FROM ${table} WHERE rating_id = ?`, [created.ratingId]))!;
        for (const [key, value] of Object.entries(family)) equal(saved[key], value);
      }
      equal(created.pokemonIds.length, trainer.pokemon.length);
      for (const [index, pokemonId] of created.pokemonIds.entries()) {
        const pokemon = trainer.pokemon[index];
        const saved = (await queryOne<Row>(target, 'SELECT * FROM pokemon WHERE id = ?', [pokemonId]))!;
        for (const [key, value] of Object.entries({ trainer_id: created.trainerId, ot_id: created.trainerId, species_id: pokemon.speciesId,
          pokemon_id: pokemon.pokemonId, level: pokemon.level, is_mega: Number(pokemon.isMega), is_gigantamax: Number(pokemon.isGigantamax) })) equal(saved[key], value);
        for (const [key, value] of Object.entries(pokemon.details)) equal(saved[key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)], typeof value === 'boolean' ? Number(value) : value);
      }
    }
    await rejects(() => applyPopulationTierReview(target, review, backup), /stale/);
    const corrupted = clone(application); corrupted.run.applications[0].created[0].trainerId += 1;
    await rejects(() => validatePopulationRun(target, corrupted), /changed worldwide run/);
    const repeated = clone(application.run); repeated.applications.push(repeated.applications[0]);
    await rejects(() => validatePopulationRun(target, repeated), /changed worldwide run/);
    const next = await createPopulationTierProposal(target, application, 'pwtr_3400_3600');
    equal(next.trainers.length, 899);
    equal(next.plan.tiers, review.proposal.plan.tiers);
    equal(next.run!.applications.length, 1);
    const nextReview = await reviewPopulationTier(target, next);
    equal(nextReview.before.counts.active, source.trainers.filter((trainer) => trainer.active_status === 1).length + 170);
    equal(nextReview.proposal.plan.ageTargets, review.proposal.plan.ageTargets);
    const nextBackupFile = join(directory, 'next-backup.sqlite');
    execFileSync('/usr/bin/sqlite3', ['-readonly', join(directory, 'service-target.sqlite'), `.backup '${nextBackupFile}'`]);
    const nextBackup = await openDatabase(nextBackupFile, sqlite3.OPEN_READONLY);
    try {
      const second = await applyPopulationTierReview(target, nextReview, nextBackup);
      equal(second.receipt.created.length, 899);
      equal(await readPopulationCreatedFingerprint(target, application.receipt.created), application.receipt.recordsFingerprint);
      equal(nextPopulationTierId((await validatePopulationRun(target, second)).run), 'pwtr_3300_3400');
      equal((await inspectTrainerPopulation(target)).protection, originalElite);
      await writeFile(join(directory, 'second-application.json'), `${JSON.stringify(second, null, 2)}\n`, { flag: 'wx' });
    } finally { await closeDatabase(nextBackup); }
    // The moved shared helpers still support the old single-region exact apply path.
    const legacy = await copy('legacy');
    try {
      const legacySource = await readPopulationSource(legacy);
      const legacyPlan = planTrainerPopulationFromSource(legacySource, { ...review.proposal.plan.settings.planning, batch: { regionId: 1, count: 2 } });
      const { generationPreferenceChance: _newOption, ...pokemon } = review.proposal.plan.settings.pokemon;
      const proposal = await createActivePopulationProposal(legacy, { snapshot: legacyPlan.inspection.snapshot, planning: legacyPlan.settings,
        nameGender: 'random', ageRatingBias: 0.4, pokemon: { ...pokemon, generations: [] } });
      const oldReview = await reviewPopulationProposal(legacy, proposal);
      equal((await applyPopulationProposal(legacy, { proposal: oldReview.proposal, reviewToken: oldReview.reviewToken })).created.length, 2);
    } finally { await closeDatabase(legacy); }
    equal(await queryAll(target, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(target, 'PRAGMA foreign_key_check'), []);
    equal(await readPopulationWorldFingerprint(backup), baseline);
    await writeFile(join(directory, 'service-review.json'), `${JSON.stringify(review, null, 2)}\n`, { flag: 'wx' });
    await writeFile(join(directory, 'service-review.md'), report.markdown, { flag: 'wx' });
    await writeFile(join(directory, 'service-review.csv'), report.csv, { flag: 'wx' });
    await writeFile(join(directory, 'application.json'), `${JSON.stringify(application, null, 2)}\n`, { flag: 'wx' });
    await writeFile(join(directory, 'next-review.json'), `${JSON.stringify(nextReview, null, 2)}\n`, { flag: 'wx' });
    const summary = { checks, firstAppliedOnCopy: 170, firstPokemonOnCopy: pokemonIds.size, secondAppliedOnCopy: 899, baseline,
      firstAfter: application.receipt.afterFingerprint, after: await readPopulationWorldFingerprint(target), rollbackLateSqlFailure: true, rollbackEvidenceFailure: true,
      oldRowsTablesSchemaElitePreserved: true, exactStoredValuesChecked: true, rootAllocationsPreserved: true, canonicalWrites: false };
    await writeFile(join(directory, 'verification.json'), `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally { await closeDatabase(target); await closeDatabase(backup); await closeDatabase(stale); }
}

main().catch((error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : 'Verification failed'}\n`); process.exitCode = 1; });
