import { parsePopulationPlanningInput, PopulationPlanningError } from './trainer-population.validation';
import { parsePopulationPokemonSettings, populationNumber, populationObject } from './trainer-population-proposal.validation';
import type { WorldwidePopulationSettings } from './trainer-population-worldwide.types';

export function parseWorldwidePopulationSettings(value: unknown): WorldwidePopulationSettings {
  const input = populationObject(value, 'Worldwide settings', ['planning', 'allocationSeed', 'ageRatingBias', 'nameGender', 'pokemon', 'exposure']);
  const planning = parsePopulationPlanningInput(input.planning);
  if (!planning.regionWeights || !planning.ageTargets || planning.ageTargets.scope !== 'coverage' || planning.batch) {
    throw new PopulationPlanningError(400, 'Worldwide planning needs all regional weights and coverage age targets, without a regional batch');
  }
  if (planning.regionWeights.some((weight) => weight.cultureMultiplier !== 1)) {
    throw new PopulationPlanningError(400, 'Worldwide tier weights must be constant across rating bands; use cultureMultiplier 1');
  }
  if (typeof input.allocationSeed !== 'string' || !input.allocationSeed.trim() || input.allocationSeed.length > 200) {
    throw new PopulationPlanningError(400, 'allocationSeed must be a non-empty string of at most 200 characters');
  }
  if (input.nameGender !== 'random' && input.nameGender !== 'M' && input.nameGender !== 'F') {
    throw new PopulationPlanningError(400, 'nameGender must be random, M or F');
  }
  const pokemon = populationObject(input.pokemon, 'Worldwide Pokemon settings', ['types', 'fields', 'specialistPercentage', 'dualTypePercentage', 'rosterSize', 'specialOwnership', 'generationPreferenceChance']);
  const { generationPreferenceChance, ...preferences } = pokemon;
  const { generations: _resolvedPerTrainer, ...parsedPokemon } = parsePopulationPokemonSettings({ ...preferences, generations: [] });
  const exposure = populationObject(input.exposure, 'Exposure settings', ['nativeGenerations', 'additionalRegionCountPercentages']);
  if (!Array.isArray(exposure.nativeGenerations) || exposure.nativeGenerations.length === 0) {
    throw new PopulationPlanningError(400, 'Supply explicit native region/generation mappings');
  }
  const nativeGenerations = exposure.nativeGenerations.map((value: unknown) => {
    const mapping = populationObject(value, 'Native generation', ['regionId', 'generation']);
    return {
      regionId: populationNumber(mapping.regionId, 'Native regionId', 1, Number.MAX_SAFE_INTEGER, true),
      generation: populationNumber(mapping.generation, 'Native generation', 1, 9, true),
    };
  });
  if (new Set(nativeGenerations.map((mapping) => mapping.regionId)).size !== nativeGenerations.length
    || nativeGenerations.some((mapping) => !planning.regionWeights!.some((weight) => weight.regionId === mapping.regionId))) {
    throw new PopulationPlanningError(400, 'Native generation mappings need distinct, included regions');
  }
  const percentages = exposure.additionalRegionCountPercentages;
  if (!Array.isArray(percentages) || percentages.length !== 3) {
    throw new PopulationPlanningError(400, 'Exposure percentages must specify zero, one and two additional regions');
  }
  const parsedPercentages = percentages.map((percentage: unknown) => populationNumber(percentage, 'Exposure percentage', 0, 100));
  if (Math.abs(parsedPercentages.reduce((sum, percentage) => sum + percentage, 0) - 100) > 1e-6
    || nativeGenerations.length < (parsedPercentages[2] > 0 ? 3 : parsedPercentages[1] > 0 ? 2 : 1)) {
    throw new PopulationPlanningError(400, 'Exposure percentages must total 100 with enough distinct non-home regions');
  }
  return {
    planning: { regionWeights: planning.regionWeights, ageTargets: planning.ageTargets },
    allocationSeed: input.allocationSeed, nameGender: input.nameGender,
    ageRatingBias: populationNumber(input.ageRatingBias, 'ageRatingBias', 0, 1),
    pokemon: { ...parsedPokemon, generationPreferenceChance: populationNumber(generationPreferenceChance, 'generationPreferenceChance', 0, 1) },
    exposure: { nativeGenerations, additionalRegionCountPercentages: parsedPercentages as [number, number, number] },
  };
}
