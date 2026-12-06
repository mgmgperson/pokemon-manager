import { calculatePokemonStats } from '../../../generators/pokemonSetGenerator';
import { allSpecies } from '../../../reference-data/pokemon-species';
import { calculateAge, TrainerManagementError } from '../management/trainer-management.service';
import { parsePopulationTrainer } from './trainer-population-artifact.validation';
import { preferredPopulationGenerations } from './trainer-population-exposure';
import { populationObject, populationNumber } from './trainer-population-proposal.validation';
import { SPECIAL_OWNERSHIP_KINDS, type ActivePopulationProposalInput, type PopulationTrainerProposal } from './trainer-population-proposal.types';
import type { PopulationSource } from './trainer-population.repository';
import { PopulationPlanningError } from './trainer-population.validation';
import type { PopulationRosterExposure, PopulationTierProposal, WorldwidePopulationPlan } from './trainer-population-worldwide.types';
import { parsePopulationRun } from './trainer-population-run.service';

export function projectedPopulationTierRanks(source: PopulationSource, trainers: readonly PopulationTrainerProposal[]): Map<number, number> {
  const ratings = [
    ...source.trainers.filter((trainer) => trainer.active_status === 1).map((trainer) => trainer.pwtr_rating),
    ...trainers.map((trainer) => trainer.profile.pwtrRating),
  ].filter((rating): rating is number => rating !== null && Number.isFinite(rating)).sort((a, b) => b - a);
  const ranks = new Map<number, number>();
  ratings.forEach((rating, index) => { if (!ranks.has(rating)) ranks.set(rating, index + 1); });
  return ranks;
}

export function populationTierTrainerBrief(plan: WorldwidePopulationPlan, regionId: number, generations: number[]): ActivePopulationProposalInput {
  const { generationPreferenceChance: _perCallOption, ...pokemon } = plan.settings.pokemon;
  return { snapshot: plan.source.snapshot, planning: { ...plan.settings.planning, batch: { regionId, count: 1 } },
    ageRatingBias: plan.settings.ageRatingBias, nameGender: plan.settings.nameGender, pokemon: { ...pokemon, generations } };
}

function parseExposure(value: unknown, plan: WorldwidePopulationPlan): PopulationRosterExposure {
  const record = populationObject(value, 'Roster exposure', ['trainerKey', 'homeRegionId', 'additionalRegionIds', 'preferredGenerations']);
  if (typeof record.trainerKey !== 'string' || !Array.isArray(record.additionalRegionIds) || !Array.isArray(record.preferredGenerations)) {
    throw new PopulationPlanningError(400, 'Exposure needs a trainer key, additional regions and preferred generations');
  }
  const homeRegionId = populationNumber(record.homeRegionId, 'Home region', 1, Number.MAX_SAFE_INTEGER, true);
  const additionalRegionIds = record.additionalRegionIds.map((id: unknown) => populationNumber(id, 'Exposure region', 1, Number.MAX_SAFE_INTEGER, true));
  const preferredGenerations = record.preferredGenerations.map((id: unknown) => populationNumber(id, 'Preferred generation', 1, 9, true));
  if (additionalRegionIds.length > 2 || new Set(additionalRegionIds).size !== additionalRegionIds.length
    || additionalRegionIds.includes(homeRegionId) || additionalRegionIds.some((id) => !plan.settings.exposure.nativeGenerations.some((mapping) => mapping.regionId === id))
    || plan.settings.exposure.additionalRegionCountPercentages[additionalRegionIds.length] === 0
    || JSON.stringify(preferredGenerations) !== JSON.stringify(preferredPopulationGenerations(homeRegionId, additionalRegionIds, plan.settings.exposure))) {
    throw new PopulationPlanningError(400, 'Exposure regions/generations do not match the explicit home/exposure policy');
  }
  return { trainerKey: record.trainerKey, homeRegionId, additionalRegionIds, preferredGenerations };
}

export function parsePopulationTierProposal(value: unknown, plan: WorldwidePopulationPlan, source: PopulationSource, rebuildDerived = false): PopulationTierProposal {
  try {
    const record = populationObject(value, 'Tier proposal', ['version', 'mode', 'status', 'proposalId', 'tierId', 'plan', 'trainers', 'exposures', 'run']);
    const tier = plan.tiers.find((tier) => tier.id === record.tierId);
    if ((record.version !== 1 && record.version !== 2) || (record.version === 2 && record.run === undefined) || record.mode !== 'worldwide-tier-preview' || record.status !== 'complete'
      || typeof record.proposalId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(record.proposalId)
      || JSON.stringify(record.plan) !== JSON.stringify(plan) || !tier || tier.additionTarget === 0) {
      throw new PopulationPlanningError(400, 'A complete supported tier proposal bound to the validated plan is required');
    }
    if (!Array.isArray(record.trainers) || record.trainers.length !== tier.additionTarget
      || !Array.isArray(record.exposures) || record.exposures.length !== tier.additionTarget) {
      throw new PopulationPlanningError(400, 'Tier records must exactly fill the frozen allocation; partial/extra tiers are not complete');
    }
    const exposures = record.exposures.map((value: unknown) => parseExposure(value, plan));
    const byKey = new Map(exposures.map((exposure) => [exposure.trainerKey, exposure]));
    if (byKey.size !== exposures.length) throw new PopulationPlanningError(400, 'Exposure keys must be distinct');
    const gameDate = new Date(`${plan.source.gameDate}T00:00:00.000Z`);
    const keys = new Set<string>();
    const counts = new Map<string, number>();
    const trainers = record.trainers.map((value: unknown) => {
      const key = value && typeof value === 'object' && 'key' in value ? value.key : undefined;
      const exposure = typeof key === 'string' ? byKey.get(key) : undefined;
      if (!exposure || !exposure.trainerKey.startsWith(`${record.proposalId}:`) || keys.has(exposure.trainerKey)) {
        throw new PopulationPlanningError(400, 'Every distinct trainer key needs exactly one matching exposure');
      }
      keys.add(exposure.trainerKey);
      const brief = populationTierTrainerBrief(plan, exposure.homeRegionId, exposure.preferredGenerations);
      const trainer = parsePopulationTrainer(value, gameDate, brief);
      if (trainer.pokemon.length < (brief.pokemon.rosterSize?.minimum ?? 6) || trainer.pokemon.length > (brief.pokemon.rosterSize?.maximum ?? 24)
        || (brief.nameGender !== 'random' && trainer.nameGender !== brief.nameGender)) {
        throw new PopulationPlanningError(400, 'Roster size/name gender must match the generation brief');
      }
      const pwtr = trainer.profile.pwtrRating!;
      const band = plan.inspection.ratingBands.find((band) => pwtr >= band.minimum && pwtr < (band.generationMaximumExclusive ?? -Infinity));
      const age = calculateAge(new Date(`${trainer.profile.birthdate}T00:00:00.000Z`), gameDate);
      const ageIndex = plan.ageTargets.bands.findIndex((band) => age >= band.minimum && age <= band.maximum);
      const hometown = source.cities.find((city) => city.id === trainer.profile.hometownCityId);
      if (!band || (!rebuildDerived && band.id !== trainer.ratingBandId) || pwtr < tier.minimum || pwtr >= tier.maximumExclusive
        || Math.abs(pwtr * 100 - Math.round(pwtr * 100)) > 1e-7 || ageIndex < 0 || (!rebuildDerived && (trainer.age !== age
        || trainer.ageBand?.minimum !== plan.ageTargets.bands[ageIndex].minimum || trainer.ageBand?.maximum !== plan.ageTargets.bands[ageIndex].maximum))
        || trainer.profile.regionId !== exposure.homeRegionId || !hometown || hometown.region_id !== exposure.homeRegionId || hometown.name !== trainer.profile.hometownName) {
        throw new PopulationPlanningError(400, 'Trainer rating, age, region or hometown is inconsistent with its frozen allocation');
      }
      trainer.age = age; trainer.ratingBandId = band.id;
      trainer.ageBand = { minimum: plan.ageTargets.bands[ageIndex].minimum, maximum: plan.ageTargets.bands[ageIndex].maximum };
      const cellKey = `${exposure.homeRegionId}:${band.id}:${ageIndex}`;
      counts.set(cellKey, (counts.get(cellKey) ?? 0) + 1);
      const specials = populationObject(trainer.specialOwnership, 'Special ownership', SPECIAL_OWNERSHIP_KINDS);
      const actual = {
        legendary: trainer.pokemon.filter((pokemon) => allSpecies.find((species) => species.id === pokemon.speciesId)!.isLegendary).length,
        mythical: trainer.pokemon.filter((pokemon) => allSpecies.find((species) => species.id === pokemon.speciesId)!.isMythical).length,
        mega: trainer.pokemon.filter((pokemon) => pokemon.isMega).length,
        gmax: trainer.pokemon.filter((pokemon) => pokemon.isGigantamax).length,
      };
      for (const kind of SPECIAL_OWNERSHIP_KINDS) {
        const setting = brief.pokemon.specialOwnership[kind];
        if ((!rebuildDerived && specials[kind] !== actual[kind]) || actual[kind] > (setting.chancePercent > 0 ? setting.count : 0)) {
          throw new PopulationPlanningError(400, 'Special ownership must match the exact roster and allowed slots');
        }
      }
      trainer.specialOwnership = actual;
      for (const pokemon of rebuildDerived ? [] : trainer.pokemon) {
        const stats = calculatePokemonStats(pokemon.pokemonId, pokemon.level, pokemon.details);
        if (Object.entries(stats).some(([key, value]) => pokemon.details[key as keyof typeof stats] !== value)) {
          throw new PopulationPlanningError(400, 'Pokemon stats do not match the generated details');
        }
      }
      return trainer;
    });
    if (counts.size !== tier.allocations.length || tier.allocations.some((cell) => counts.get(`${cell.regionId}:${cell.ratingBandId}:${cell.ageBandIndex}`) !== cell.count)) {
      throw new PopulationPlanningError(400, 'Trainer counts differ from the frozen regional/rating/age cells');
    }
    const currentRanks = projectedPopulationTierRanks(source, trainers);
    if (trainers.some((trainer) => trainer.profile.peakRank! > currentRanks.get(trainer.profile.pwtrRating!)!)) {
      throw new PopulationPlanningError(409, 'Career peak rank cannot be worse than projected current rank; correct and re-review the proposal');
    }
    return { version: record.version as 1 | 2, mode: 'worldwide-tier-preview', status: 'complete', proposalId: record.proposalId,
      tierId: tier.id, plan, trainers, exposures, ...(record.run === undefined ? {} : { run: parsePopulationRun(record.run) }) };
  } catch (error) {
    if (error instanceof TrainerManagementError) throw new PopulationPlanningError(error.status, error.message);
    throw error;
  }
}
