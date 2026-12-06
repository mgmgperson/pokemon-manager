import { chooseWeighted } from './trainer-population-allocation';
import type { PopulationRosterExposure, WorldwidePopulationSettings } from './trainer-population-worldwide.types';

export function preferredPopulationGenerations(homeRegionId: number, additionalRegionIds: readonly number[],
  settings: WorldwidePopulationSettings['exposure']): number[] {
  const exposed = new Set([homeRegionId, ...additionalRegionIds]);
  return [...new Set(settings.nativeGenerations.filter((mapping) => exposed.has(mapping.regionId))
    .map((mapping) => mapping.generation))].sort((left, right) => left - right);
}

export function drawPopulationExposure(homeRegionId: number, trainerKey: string,
  settings: WorldwidePopulationSettings['exposure'], random: () => number = Math.random): PopulationRosterExposure {
  const count = chooseWeighted([0, 1, 2], settings.additionalRegionCountPercentages, random);
  const eligible = settings.nativeGenerations.map((mapping) => mapping.regionId).filter((id) => id !== homeRegionId);
  const additionalRegionIds: number[] = [];
  for (let index = 0; index < count; index += 1) {
    additionalRegionIds.push(eligible.splice(Math.floor(random() * eligible.length), 1)[0]);
  }
  return { trainerKey, homeRegionId, additionalRegionIds,
    preferredGenerations: preferredPopulationGenerations(homeRegionId, additionalRegionIds, settings) };
}
