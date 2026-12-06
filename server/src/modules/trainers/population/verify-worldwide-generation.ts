import assert from 'assert/strict';
import { createHash } from 'crypto';
import { readFile, realpath, writeFile } from 'fs/promises';
import { join } from 'path';
import { performance } from 'perf_hooks';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { allSpecies } from '../../../reference-data/pokemon-species';
import { generatePokemonTeam } from '../../../generators/pokemonGenerator';
import { generatePokemonDetails } from '../../../generators/pokemonSetGenerator';
import { Abilities } from '../../../reference-data/enums/abilities';
import { allPokemon } from '../../../reference-data/pokemon';
import { drawPopulationExposure } from './trainer-population-exposure';
import { parsePopulationArtifact } from './trainer-population-artifact.validation';
import { parseActivePopulationProposalInput } from './trainer-population-proposal.validation';
import { parsePopulationProposalInput } from './trainer-population-inactive.validation';
import { readPopulationSource, readPopulationNamePools } from './trainer-population.repository';
import { planTrainerPopulationFromSource } from './trainer-population.service';
import { createActivePopulationProposal } from './trainer-population-proposal.service';
import { planWorldwidePopulationFromSource } from './trainer-population-worldwide.service';
import { parsePopulationTierProposal } from './trainer-population-tier.validation';
import { createPopulationTierProposal, validatePopulationTierPlan } from './trainer-population-tier.service';
import type { PopulationTierProposal } from './trainer-population-worldwide.types';

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

async function main(): Promise<void> {
  const [copyArgument, namesArgument, settingsArgument, outputArgument, ...extra] = process.argv.slice(2);
  if (!copyArgument || !namesArgument || !settingsArgument || !outputArgument || extra.length) {
    throw new Error('Usage: verify-worldwide-generation.ts <disposable-copy.sqlite> <names.sqlite> <settings.json> <new-output-directory>');
  }
  const copy = await realpath(copyArgument);
  const output = await realpath(outputArgument);
  if (!/^\/private\/tmp\/pokemon-worldwide-generation\.[a-zA-Z0-9]+\/source\.sqlite$/.test(copy)) {
    throw new Error('Verification may prepare naming weights only on its explicit disposable /private/tmp/pokemon-worldwide-generation.* copy');
  }
  const namesFile = await realpath(namesArgument);
  const digest = async (file: string): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
  const namesHash = await digest(namesFile);
  const settings: unknown = JSON.parse(await readFile(settingsArgument, 'utf8'));
  let checks = 0;
  const equal = (actual: unknown, expected: unknown): void => { assert.deepEqual(actual, expected); checks += 1; };
  const check = (condition: boolean): void => { assert(condition); checks += 1; };
  const rejects = (work: () => unknown, pattern: RegExp): void => { assert.throws(work, pattern); checks += 1; };
  const rejectsAsync = async (work: () => Promise<unknown>, pattern: RegExp): Promise<void> => { await assert.rejects(work, pattern); checks += 1; };
  const names = await openDatabase(namesFile, sqlite3.OPEN_READONLY);
  const preparation = await openDatabase(copy, sqlite3.OPEN_READWRITE);
  try {
    const source = await readPopulationSource(preparation);
    const pools = await readPopulationNamePools(names);
    const plan = planWorldwidePopulationFromSource(source, settings, { file: namesFile, sha256: namesHash, pools });
    if (plan.readiness.naming.corrections.length > 0) {
      await rejectsAsync(() => createPopulationTierProposal(preparation, plan, plan.tiers[0].id), /Naming corrections/);
    }
    await runInTransaction(preparation, async () => {
      for (const correction of plan.readiness.naming.corrections) {
        await runStatement(preparation, 'DELETE FROM region_name_frequency WHERE region_id = ? AND type = ?', [correction.regionId, correction.kind]);
        for (const row of correction.after) await runStatement(preparation,
          'INSERT INTO region_name_frequency (region_id, type, country, frequency) VALUES (?, ?, ?, ?)', [correction.regionId, correction.kind, row.country, row.frequency]);
      }
    });
    const corrected = await readPopulationSource(preparation);
    equal(corrected.trainers, source.trainers); equal(corrected.regions, source.regions);
    equal(corrected.locations, source.locations); equal(corrected.cities, source.cities);
    for (const row of source.nameFrequencies.filter((row) => !plan.readiness.naming.corrections.some((change) => change.regionId === row.region_id && change.kind === row.type))) {
      equal(corrected.nameFrequencies.find((candidate) => candidate.id === row.id), row);
    }
  } finally { await closeDatabase(preparation); }
  const database = await openDatabase(copy, sqlite3.OPEN_READONLY);
  try {
    const source = await readPopulationSource(database);
    const pools = await readPopulationNamePools(names);
    const plan = planWorldwidePopulationFromSource(source, settings, { file: namesFile, sha256: namesHash, pools });
    equal(plan.readiness.blockers, []);
    const baseline = await digest(copy);
    // Deterministic test RNG only; production generation never replaces Math.random.
    const random = Math.random;
    const withSeed = <T>(seed: number, work: () => T): T => {
      let state = seed >>> 0;
      Math.random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
      try { return work(); } finally { Math.random = random; }
    };
    const baseOptions = { teamSize: 6, uniqueSpecies: true };
    for (const id of [10278, 10279]) {
      const pokemon = allPokemon.find((pokemon) => pokemon.id === id)!;
      const details = generatePokemonDetails({ trainerId: 0, trainerFirstName: 'Test', trainerLastName: 'Trainer',
        trainerBirthdate: '2000-01-01', trainerPwtrRating: 3500, gameDate: plan.source.gameDate,
        speciesId: pokemon.species, pokemonId: id, level: 75, rosterLevels: [75, 75, 75, 75, 75, 75] });
      equal(typeof Abilities[details.abilityId], 'string');
    }
    const defaultTeam = withSeed(73, () => generatePokemonTeam(72, [], [1], [], baseOptions));
    equal(withSeed(73, () => generatePokemonTeam(72, [], [1], [], { ...baseOptions, generationPreferenceChance: 0.9 })), defaultTeam);
    withSeed(73, () => generatePokemonTeam(72, [], [1], [], { ...baseOptions, generationPreferenceChance: 0.6 }));
    equal(withSeed(73, () => generatePokemonTeam(72, [], [1], [], baseOptions)), defaultTeam);
    for (const chance of [-0.01, 1.01, NaN, Infinity, null as unknown as number]) {
      rejects(() => generatePokemonTeam(72, [], [1], [], { ...baseOptions, generationPreferenceChance: chance }), /between 0 and 1/);
    }
    const strict = withSeed(11, () => generatePokemonTeam(72, [], [1], [], { ...baseOptions, generationPreferenceChance: 0, strictGenerationPreferences: true }));
    check(strict.every((pokemon) => allSpecies.find((species) => species.id === pokemon.species_id)!.generation === 1));
    const forced = withSeed(11, () => generatePokemonTeam(72, [], [1], [], { ...baseOptions, generationPreferenceChance: 1 }));
    check(forced.every((pokemon) => allSpecies.find((species) => species.id === pokemon.species_id)!.generation === 1));
    equal(generatePokemonTeam(72, [], [999], [], { ...baseOptions, generationPreferenceChance: 1 }).length, 6);

    const exposureSettings = plan.settings.exposure;
    for (const home of plan.inspection.regions.map((region) => region.id)) for (const draw of [0, 0.8, 0.99]) {
      const exposure = drawPopulationExposure(home, 'test-key', exposureSettings, () => draw);
      equal(exposure.additionalRegionIds.length, draw === 0 ? 0 : draw === 0.8 ? 1 : 2);
      equal(new Set(exposure.additionalRegionIds).size, exposure.additionalRegionIds.length);
      check(!exposure.additionalRegionIds.includes(home));
      check(exposure.additionalRegionIds.every((id) => exposureSettings.nativeGenerations.some((mapping) => mapping.regionId === id)));
      const expected = exposureSettings.nativeGenerations.filter((mapping) => [home, ...exposure.additionalRegionIds].includes(mapping.regionId))
        .map((mapping) => mapping.generation).sort((a, b) => a - b);
      equal(exposure.preferredGenerations, [...new Set(expected)]);
    }
    equal(drawPopulationExposure(11, 'galar', exposureSettings, () => 0).preferredGenerations, [8]);
    for (const home of [8, 9, 10, 12]) equal(drawPopulationExposure(home, 'worldwide', exposureSettings, () => 0).preferredGenerations, []);

    const tamperedPlan = clone(plan); tamperedPlan.tiers[0].allocations[0].count += 1;
    await rejectsAsync(() => validatePopulationTierPlan(database, tamperedPlan), /stale, changed/);
    const crossSave = clone(plan); crossSave.source.databaseFile += '.other';
    await rejectsAsync(() => validatePopulationTierPlan(database, crossSave), /stale, changed/);
    await rejectsAsync(() => createPopulationTierProposal(database, plan, 'not-a-tier'), /non-empty tier/);
    let progress = 0;
    const started = performance.now();
    const proposal = await createPopulationTierProposal(database, plan, plan.tiers[0].id, (completed, total) => {
      equal(completed, ++progress); equal(total, plan.tiers[0].additionTarget);
      if (completed % 25 === 0 || completed === total) process.stderr.write(`Stage 2 verification: ${completed}/${total}\n`);
    });
    const elapsedSeconds = (performance.now() - started) / 1000;
    equal(proposal.trainers.length, 170);
    equal(proposal.exposures.length, 170);
    equal(proposal.plan.tiers, plan.tiers);
    equal(parsePopulationTierProposal(JSON.parse(JSON.stringify(proposal)) as unknown, plan, source), proposal);
    const mutate = (edit: (proposal: PopulationTierProposal) => void, message: RegExp): void => {
      const changed = clone(proposal); edit(changed); rejects(() => parsePopulationTierProposal(changed, plan, source), message);
    };
    mutate((p) => p.trainers.pop(), /exactly fill/);
    mutate((p) => p.trainers.push(p.trainers[0]), /exactly fill/);
    mutate((p) => { p.exposures[0].preferredGenerations = [9, 9]; }, /regions\/generations/);
    mutate((p) => { p.exposures[0].additionalRegionIds = [p.exposures[0].homeRegionId]; }, /regions\/generations/);
    mutate((p) => { p.exposures[1].trainerKey = p.exposures[0].trainerKey; }, /distinct/);
    mutate((p) => { p.trainers[0].profile.pwtrRating = 4000; p.trainers[0].profile.peakRating = 4500; }, /inconsistent/);
    mutate((p) => { p.trainers[0].age += 1; }, /inconsistent/);
    mutate((p) => { p.trainers[0].pokemon[0].details.hp += 1; }, /stats do not match/);
    mutate((p) => { p.trainers[0].specialOwnership.mega += 1; }, /Special ownership/);
    mutate((p) => { p.trainers[0].pokemon[0].details.otName = 'not the trainer'; }, /no longer matches/);
    const malformed: unknown = { ...proposal, status: 'incomplete' };
    rejects(() => parsePopulationTierProposal(malformed, plan, source), /complete supported/);
    for (const trainer of proposal.trainers) {
      equal(new Set(trainer.pokemon.map((pokemon) => pokemon.speciesId)).size, trainer.pokemon.length);
      check(trainer.profile.pwtrRating! < plan.inspection.protection.ceilingExclusive!);
      check(trainer.pokemon.every((pokemon) => pokemon.level >= 25 && pokemon.level <= 99));
    }
    // A forced progress failure must not return a complete proposal or change the copy.
    await rejectsAsync(() => createPopulationTierProposal(database, plan, plan.tiers[0].id, () => { throw new Error('injected generation failure'); }), /failed after 1\/170.*injected generation failure/);
    const oldPlan = planTrainerPopulationFromSource(source, { ...plan.settings.planning, batch: { regionId: 1, count: 2 } });
    const oldBrief = { snapshot: oldPlan.inspection.snapshot, planning: oldPlan.settings, nameGender: 'random', ageRatingBias: 0.4,
      pokemon: { types: [], generations: [1], fields: [], specialistPercentage: 50, dualTypePercentage: 50, rosterSize: null, specialOwnership: plan.settings.pokemon.specialOwnership } };
    const oldProposal = await createActivePopulationProposal(database, oldBrief);
    equal(parsePopulationArtifact(oldProposal, new Date(`${plan.source.gameDate}T00:00:00.000Z`)), oldProposal);
    rejects(() => parseActivePopulationProposalInput({ ...oldBrief, planning: { ...oldPlan.settings, batch: { regionId: 1, count: 101 } } }), /at most 100/);
    equal(parsePopulationProposalInput({ cohort: 'inactive', battleCounters: 'unrecorded-zero', snapshot: oldPlan.inspection.snapshot,
      batch: { regionId: 1, count: 2 }, ageRange: { minimum: 40, maximum: 80 }, peakAbility: { minimum: 60, maximum: 80 },
      declinePoints: { minimum: 5, maximum: 15 }, peakYear: null, nameGender: 'random', pokemon: oldBrief.pokemon }).nameGender, 'random');
    equal(await digest(copy), baseline); equal(await digest(namesFile), namesHash);
    equal(await queryAll(database, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    equal(await queryAll(database, 'PRAGMA foreign_key_check'), []);
    const serialized = `${JSON.stringify(proposal, null, 2)}\n`;
    await writeFile(join(output, 'copy-plan.json'), `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
    await writeFile(join(output, 'copy-tier.json'), serialized, { flag: 'wx' });
    const verification = { checks, disposableCopy: copy, generatedTrainers: proposal.trainers.length,
      pokemonCount: proposal.trainers.reduce((sum, trainer) => sum + trainer.pokemon.length, 0),
      tierId: proposal.tierId, elapsedSeconds, artifactBytes: Buffer.byteLength(serialized), peakRssBytes: process.resourceUsage().maxRSS * 1024,
      saveHashAfterNamingPreparation: baseline, previewWrites: false, canonicalGeneration: false,
      limits: 'First tier only; largest-tier scale, sequential receipts, full reports and application remain later stages.' };
    await writeFile(join(output, 'verification.json'), `${JSON.stringify(verification, null, 2)}\n`, { flag: 'wx' });
    process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`);
  } finally { await closeDatabase(database); await closeDatabase(names); }
}

main().catch((error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : 'Verification failed'}\n`); process.exitCode = 1; });
