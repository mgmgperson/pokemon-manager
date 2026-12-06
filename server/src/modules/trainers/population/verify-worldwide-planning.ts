import assert from 'assert/strict';
import { createHash } from 'crypto';
import { readFile, realpath } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { RANK_BREAKPOINTS } from '../../../reference-data/conversions/conversions';
import { readPopulationSource, readPopulationNamePools, type PopulationSource } from './trainer-population.repository';
import { planTrainerPopulationFromSource } from './trainer-population.service';
import { preparePopulationNaming } from './trainer-population-naming';
import { pairPopulationAgeBands } from './trainer-population-proposal.service';
import { chooseWeighted } from './trainer-population-allocation';
import { parseActivePopulationProposalInput } from './trainer-population-proposal.validation';
import { planWorldwidePopulationFromSource } from './trainer-population-worldwide.service';
import type { WorldwidePopulationSettings } from './trainer-population-worldwide.types';

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

async function main(): Promise<void> {
  const [databaseArgument, namesArgument, settingsArgument, ...extra] = process.argv.slice(2);
  if (!databaseArgument || !namesArgument || !settingsArgument || extra.length) {
    throw new Error('Usage: ts-node .../verify-worldwide-planning.ts <existing-copy.sqlite> <names.sqlite> <settings.json>; read-only');
  }
  const databaseFile = await realpath(databaseArgument);
  const namesFile = await realpath(namesArgument);
  const digest = async (file: string): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
  const before = await Promise.all([digest(databaseFile), digest(namesFile)]);
  const database = await openDatabase(databaseFile, sqlite3.OPEN_READONLY);
  const namesDatabase = await openDatabase(namesFile, sqlite3.OPEN_READONLY);
  let checks = 0;
  const equal = (actual: unknown, expected: unknown): void => { assert.deepEqual(actual, expected); checks += 1; };
  const check = (condition: boolean): void => { assert(condition); checks += 1; };
  const rejects = (work: () => unknown, pattern: RegExp): void => { assert.throws(work, pattern); checks += 1; };
  try {
    const source = await readPopulationSource(database);
    const pools = await readPopulationNamePools(namesDatabase);
    const reference = { file: namesFile, sha256: before[1], pools };
    const settings: unknown = JSON.parse(await readFile(settingsArgument, 'utf8'));
    const plan = planWorldwidePopulationFromSource(source, settings, reference);
    const original = JSON.stringify(source);
    equal(plan, planWorldwidePopulationFromSource(source, settings, reference));
    equal(JSON.stringify(source), original);
    equal(plan.tiers.map((tier) => [tier.minimum, tier.maximumExclusive]), [[3600, 3800], [3400, 3600], [3300, 3400], [3200, 3300], [3100, 3200], [3000, 3100]]);
    equal(plan.regionalTargets.length, source.regions.length);
    const sqlCounts = await queryOne<{ active: number; inactive: number }>(database,
      'SELECT SUM(active_status = 1) AS active, SUM(active_status = 0) AS inactive FROM trainer');
    equal(plan.inspection.counts.active, sqlCounts!.active);
    equal(plan.inspection.counts.inactive, sqlCounts!.inactive);
    const elite = await queryAll<{ id: number; pwtr_rating: number }>(database,
      'SELECT id, pwtr_rating FROM trainer WHERE active_status = 1 AND pwtr_rating IS NOT NULL ORDER BY pwtr_rating DESC, id LIMIT 200');
    equal(plan.inspection.protection.members.map((member) => [member.id, member.pwtr]), elite.map((member) => [member.id, member.pwtr_rating]));
    const tally = new Map<string, number>();
    const add = (key: string, count: number): void => { tally.set(key, (tally.get(key) ?? 0) + count); };
    for (const tier of plan.tiers) {
      const keys = new Set<string>();
      for (const cell of tier.allocations) {
        const band = plan.inspection.ratingBands.find((band) => band.id === cell.ratingBandId)!;
        check(Number.isSafeInteger(cell.count) && cell.count > 0);
        check(band.minimum >= tier.minimum && band.generationMaximumExclusive! <= tier.maximumExclusive
          && band.generationMaximumExclusive! <= plan.inspection.protection.ceilingExclusive!);
        check(Number.isInteger(cell.ageBandIndex) && cell.ageBandIndex >= 0 && cell.ageBandIndex < plan.ageTargets.bands.length);
        const key = `${cell.regionId}:${cell.ratingBandId}:${cell.ageBandIndex}`;
        check(!keys.has(key)); keys.add(key);
        check(source.regions.some((region) => region.id === cell.regionId));
        add(`region:${cell.regionId}:${cell.ratingBandId}`, cell.count);
        add(`age:${cell.ageBandIndex}`, cell.count);
        add(`band:${cell.ratingBandId}`, cell.count);
      }
      equal(tier.allocations.reduce((sum, cell) => sum + cell.count, 0), tier.additionTarget);
    }
    equal(plan.tiers.reduce((sum, tier) => sum + tier.additionTarget, 0), plan.inspection.referenceProjection.additions);
    const references = RANK_BREAKPOINTS.filter(([, rating]) => rating >= 3000);
    for (const [index, band] of plan.inspection.ratingBands.entries()) {
      equal(band.referenceCount, references[index][0] - (references[index - 1]?.[0] ?? 0));
      const existing = await queryOne<{ count: number }>(database,
        'SELECT COUNT(*) AS count FROM trainer WHERE active_status = 1 AND pwtr_rating >= ? AND (? IS NULL OR pwtr_rating < ?)',
        [band.minimum, band.maximumExclusive, band.maximumExclusive]);
      equal(band.existing, existing!.count);
      equal(tally.get(`band:${band.id}`) ?? 0, band.eligibleAdditions);
      equal(plan.regionalTargets.reduce((sum, region) => sum + region.bands[index].additionTarget, 0), band.eligibleAdditions);
    }
    for (const region of plan.regionalTargets) for (const band of region.bands) {
      equal(tally.get(`region:${region.regionId}:${band.bandId}`) ?? 0, band.additionTarget);
    }
    for (const [index, band] of plan.ageTargets.bands.entries()) {
      equal(tally.get(`age:${index}`) ?? 0, band.deficit);
      equal(band.existing + (tally.get(`age:${index}`) ?? 0), band.target);
    }
    equal(plan.ageTargets.bands.reduce((sum, band) => sum + band.target, 0), plan.ageTargets.finalPopulation);
    const differentSeed = planWorldwidePopulationFromSource(source, { ...plan.settings, allocationSeed: 'different-allocation' }, reference);
    equal(differentSeed.regionalTargets, plan.regionalTargets);
    equal(differentSeed.ageTargets, plan.ageTargets);
    check(JSON.stringify(differentSeed.tiers) !== JSON.stringify(plan.tiers));
    check(differentSeed.planId !== plan.planId);
    const changedSource = clone(source); changedSource.databaseFile += '.other';
    check(planWorldwidePopulationFromSource(changedSource, plan.settings, reference).planId !== plan.planId);
    check(planWorldwidePopulationFromSource(source, plan.settings, { ...reference, sha256: '0'.repeat(64) }).planId !== plan.planId);

    const changed = (edit: (settings: WorldwidePopulationSettings) => void): (() => unknown) => () => {
      const next = clone(plan.settings); edit(next); return planWorldwidePopulationFromSource(source, next, reference);
    };
    rejects(changed((s) => s.planning.regionWeights.pop()), /every region/);
    rejects(changed((s) => s.planning.regionWeights.forEach((weight) => { weight.populationMultiplier = 0; })), /positive total weight/);
    rejects(changed((s) => { s.planning.regionWeights[0].cultureMultiplier = 2; }), /constant/);
    rejects(changed((s) => s.planning.regionWeights.push(s.planning.regionWeights[0])), /duplicate/);
    rejects(changed((s) => { s.planning.ageTargets.bands[0].percentage = 99; }), /total 100/);
    rejects(changed((s) => { s.planning.ageTargets.bands[1].minimum = 17; }), /overlap/);
    rejects(changed((s) => { s.planning.ageTargets.bands[0].percentage = 0; s.planning.ageTargets.bands[1].percentage += 10; }), /age excesses/);
    rejects(changed((s) => { s.exposure.additionalRegionCountPercentages = [75, 20, 6]; }), /total 100/);
    rejects(changed((s) => s.exposure.nativeGenerations.push(s.exposure.nativeGenerations[0])), /distinct/);
    rejects(changed((s) => { s.exposure.nativeGenerations[0].regionId = 9999; }), /included/);
    rejects(changed((s) => { s.pokemon.generationPreferenceChance = 1.1; }), /between/);
    rejects(changed((s) => { s.ageRatingBias = Number.NaN; }), /finite/);
    rejects(changed((s) => { s.allocationSeed = ''; }), /non-empty/);
    rejects(() => planWorldwidePopulationFromSource(source, { ...plan.settings, unsupported: true }, reference), /unsupported/);
    const brokenSource = (edit: (source: PopulationSource) => void): (() => unknown) => () => {
      const next = clone(source); edit(next); return planWorldwidePopulationFromSource(next, plan.settings, reference);
    };
    rejects(brokenSource((s) => { s.gameDate = '2036-02-31'; }), /valid YYYY/);
    rejects(brokenSource((s) => { s.trainers.find((trainer) => trainer.active_status === 1)!.birthdate = null; }), /unknown\/out-of-band/);
    rejects(brokenSource((s) => { s.trainers.find((trainer) => trainer.active_status === 1)!.birthdate = '1800-01-01'; }), /unknown\/out-of-band/);
    rejects(brokenSource((s) => { s.regions[0].population = null; }), /valid region populations/);
    rejects(brokenSource((s) => { s.trainers = s.trainers.filter((trainer) => trainer.active_status !== 1).concat(s.trainers.filter((trainer) => trainer.active_status === 1).slice(0, 199)); }), /top-200/);
    rejects(brokenSource((s) => {
      const below = s.trainers.find((trainer) => trainer.active_status === 1 && trainer.pwtr_rating! < plan.inspection.protection.ceilingExclusive!)!;
      below.pwtr_rating = plan.inspection.protection.ceilingExclusive;
    }), /top-200/);
    rejects(brokenSource((s) => { s.trainers = s.trainers.filter((trainer) => trainer.active_status !== 1 || trainer.pwtr_rating! >= plan.inspection.protection.ceilingExclusive! || trainer.pwtr_rating! < 3800); }), /outside or crosses/);
    const inactive = clone(source);
    inactive.trainers.push({ ...source.trainers[0], id: 999999, active_status: 0, pwtr_rating: 9999, birthdate: null });
    const inactivePlan = planWorldwidePopulationFromSource(inactive, plan.settings, reference);
    equal(inactivePlan.tiers, plan.tiers);
    equal(inactivePlan.ageTargets, plan.ageTargets);
    equal(inactivePlan.inspection.protection, plan.inspection.protection);
    const uncovered = clone(source); uncovered.locations = uncovered.locations.filter((location) => location.region_id !== source.regions[0].id);
    const uncoveredPlan = planWorldwidePopulationFromSource(uncovered, plan.settings, reference);
    equal(uncoveredPlan.tiers, plan.tiers);
    check(!uncoveredPlan.readiness.readyForGeneration && uncoveredPlan.readiness.blockers.some((message) => message.includes('geography')));

    // Apply the proposed naming transformation in memory, preserving all other source rows.
    const corrected = clone(source);
    let temporaryId = -1;
    for (const correction of plan.readiness.naming.corrections) {
      corrected.nameFrequencies = corrected.nameFrequencies.filter((row) => row.region_id !== correction.regionId || row.type !== correction.kind);
      corrected.nameFrequencies.push(...correction.after.map((row) => ({ ...row, id: temporaryId--, region_id: correction.regionId, type: correction.kind })));
    }
    equal(preparePopulationNaming(corrected, pools), { corrections: [], issuesBefore: [], issuesAfter: [] });
    const correctedPlan = planWorldwidePopulationFromSource(corrected, plan.settings, reference);
    equal(correctedPlan.tiers, plan.tiers);
    equal(correctedPlan.readiness.blockers, []);
    check(correctedPlan.readiness.readyForGeneration);
    equal(corrected.trainers, source.trainers); equal(corrected.cities, source.cities); equal(corrected.locations, source.locations);
    for (const region of source.regions.filter((region) => !['Kanto', 'Johto', 'Haypi'].includes(region.name))) {
      equal(corrected.nameFrequencies.filter((row) => row.region_id === region.id), source.nameFrequencies.filter((row) => row.region_id === region.id));
    }
    equal(corrected.nameFrequencies.filter((row) => [1, 2].includes(row.region_id) && row.type === 'S'), source.nameFrequencies.filter((row) => [1, 2].includes(row.region_id) && row.type === 'S'));
    check(planWorldwidePopulationFromSource(corrected, plan.settings, { ...reference, pools: pools.filter((pool) => pool.country !== 'CA') }).readiness.naming.issuesAfter.length > 0);
    check(preparePopulationNaming(corrected, pools.map((pool) => pool.kind === 'F' && pool.country === 'CA' && pool.gender === 'M'
      ? { ...pool, invalid: 1 } : pool)).issuesAfter.length > 0);

    // Old contracts and stochastic pairing retain their existing meaning and draw sequence.
    const oldPlanning = { ...plan.settings.planning, batch: { regionId: source.regions[0].id, count: 10 } };
    const oldPlan = planTrainerPopulationFromSource(source, oldPlanning);
    const nativeRandom = Math.random;
    try {
      Math.random = () => 0.375;
      const pairs = pairPopulationAgeBands(oldPlan, 0.4);
      const ages = oldPlan.batch!.ageBands!.map((band) => ({ ...band }));
      let index = 0;
      for (const count of oldPlan.batch!.ratingBands) {
        const band = oldPlan.inspection.ratingBands.find((band) => band.id === count.bandId)!;
        const strength = Math.max(0, Math.min(1, (band.minimum - 3000) / Math.max(1, oldPlan.inspection.protection.ceilingExclusive! - 3000)));
        const minimum = Math.min(...ages.map((age) => age.minimum));
        const maximum = Math.max(...ages.map((age) => age.maximum));
        for (let draw = 0; draw < count.count; draw += 1) {
          const selected = chooseWeighted(ages, ages.map((age) => age.count * Math.exp(0.4 * strength * ((age.minimum + age.maximum) / 2 - minimum) / (maximum - minimum))));
          selected.count -= 1;
          equal(pairs[index++], { ratingBand: band, ageBand: { minimum: selected.minimum, maximum: selected.maximum } });
        }
      }
    } finally { Math.random = nativeRandom; }
    rejects(() => parseActivePopulationProposalInput({ snapshot: oldPlan.inspection.snapshot,
      planning: { ...oldPlanning, batch: { regionId: 1, count: 101 } }, ageRatingBias: 0.4, nameGender: 'random', pokemon: {} }), /at most 100/);
    equal(await queryAll(database, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    equal(await Promise.all([digest(databaseFile), digest(namesFile)]), before);
    process.stdout.write(`${JSON.stringify({ checks, tiers: plan.tiers.map(({ id, additionTarget }) => ({ id, additionTarget })),
      corrections: plan.readiness.naming.corrections.map(({ regionName, kind }) => ({ regionName, kind })),
      blockers: plan.readiness.blockers, databaseFile, saveAndNamesUnchanged: true, generatedTrainers: 0 }, null, 2)}\n`);
  } finally { await closeDatabase(database); await closeDatabase(namesDatabase); }
}

main().catch((error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : 'Verification failed'}\n`); process.exitCode = 1; });
