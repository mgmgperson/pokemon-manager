import type { NumericRange } from '../management/trainer-management.types';
import type { PopulationInspection, PopulationRatingBand } from './trainer-population.types';
import { PopulationPlanningError } from './trainer-population.validation';

// Largest remainders preserve integer totals; input order breaks equal remainders.
export function allocateCounts(total: number, weights: readonly number[]): number[] {
  if (total === 0) return weights.map(() => 0);
  const maximum = Math.max(...weights);
  if (!Number.isFinite(maximum) || maximum <= 0 || weights.some((weight) => !Number.isFinite(weight) || weight < 0)) {
    throw new PopulationPlanningError(400, 'Allocation needs finite non-negative weights and a positive total weight');
  }
  const normalized = weights.map((weight) => weight / maximum);
  const sum = normalized.reduce((subtotal, weight) => subtotal + weight, 0);
  const exact = normalized.map((weight) => total * weight / sum);
  const counts = exact.map(Math.floor);
  const order = exact.map((value, index) => ({ index, remainder: value - counts[index] }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (let remaining = total - counts.reduce((subtotal, count) => subtotal + count, 0), index = 0;
    remaining > 0; remaining -= 1, index += 1) counts[order[index].index] += 1;
  return counts;
}

export function chooseWeighted<T>(choices: readonly T[], weights: readonly number[], random: () => number = Math.random): T {
  const maximum = Math.max(...weights);
  if (choices.length === 0 || maximum <= 0 || !Number.isFinite(maximum)) throw new PopulationPlanningError(409, 'No usable weighted generation choices remain');
  const normalized = weights.map((weight) => weight / maximum);
  let draw = random() * normalized.reduce((sum, weight) => sum + weight, 0);
  for (let index = 0; index < choices.length; index += 1) {
    draw -= normalized[index];
    if (draw < 0) return choices[index];
  }
  return choices[choices.length - 1];
}

export function pairPopulationCounts(inspection: PopulationInspection,
  ratingCounts: ReadonlyArray<{ bandId: string; count: number }>,
  ageCounts: ReadonlyArray<NumericRange & { count: number }>, bias: number,
  random: () => number = Math.random): Array<{ ratingBand: PopulationRatingBand; ageBand: NumericRange }> {
  if (!Number.isFinite(bias) || bias < 0 || bias > 1 || ageCounts.length === 0
    || ratingCounts.reduce((sum, band) => sum + band.count, 0) !== ageCounts.reduce((sum, band) => sum + band.count, 0)) {
    throw new PopulationPlanningError(400, 'Age/rating pairing needs matching counts and a bias between 0 and 1');
  }
  const availableAges = ageCounts.map((band) => ({ ...band }));
  const minimumAge = Math.min(...availableAges.map((band) => band.minimum));
  const maximumAge = Math.max(...availableAges.map((band) => band.maximum));
  return ratingCounts.flatMap((count) => {
    const ratingBand = inspection.ratingBands.find((band) => band.id === count.bandId);
    if (!ratingBand) throw new PopulationPlanningError(400, `Unknown rating band: ${count.bandId}`);
    const strength = Math.max(0, Math.min(1, (ratingBand.minimum - inspection.ratingFloor)
      / Math.max(1, inspection.protection.ceilingExclusive! - inspection.ratingFloor)));
    return Array.from({ length: count.count }, () => {
      const age = chooseWeighted(availableAges, availableAges.map((band) => band.count * Math.exp(bias * strength
        * ((band.minimum + band.maximum) / 2 - minimumAge) / Math.max(1, maximumAge - minimumAge))), random);
      age.count -= 1;
      return { ratingBand, ageBand: { minimum: age.minimum, maximum: age.maximum } };
    });
  });
}
