import { createHash } from 'crypto';

export interface LocationEstimate {
  name: string;
  group: string;
  estimateMillions: number;
  minimumPopulation: number;
  fixedPopulation?: number;
}

export function positivePopulation(value: number | null, label: string): number {
  if (value === null || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`);
  }
  return value;
}

/** Preserves fixed populations and city floors; returns integer populations in input order. */
export function allocateLocationPopulations(
  locations: readonly LocationEstimate[], total: number, variation: number, random: () => number
): number[] {
  positivePopulation(total, 'Regional population');
  if (!locations.length || !Number.isFinite(variation) || variation < 0 || variation >= 1) {
    throw new Error('Locations are required; variation must be between 0 (inclusive) and 1 (exclusive)');
  }
  const populations = locations.map((location) => {
    positivePopulation(location.minimumPopulation, `${location.name} minimum`);
    if (!Number.isFinite(location.estimateMillions) || location.estimateMillions <= 0) {
      throw new Error(`Invalid estimate for ${location.name}`);
    }
    if (location.fixedPopulation === undefined) return 0;
    positivePopulation(location.fixedPopulation, `${location.name} fixed population`);
    if (location.fixedPopulation < location.minimumPopulation) throw new Error(`Fixed population is below the city floor for ${location.name}`);
    return location.fixedPopulation;
  });
  const required = locations.reduce((sum, location) => sum + (location.fixedPopulation ?? location.minimumPopulation), 0);
  if (!Number.isSafeInteger(required) || required > total) throw new Error('Fixed populations and city floors exceed the regional total');
  const weights = locations.map((location) => {
    if (location.fixedPopulation !== undefined) return 0;
    const sample = random();
    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw new Error('Random samples must be in [0, 1)');
    const weight = location.estimateMillions * (1 + variation * (2 * sample - 1));
    if (!Number.isFinite(weight) || weight <= 0) throw new Error(`Invalid randomized weight for ${location.name}`);
    return weight;
  });
  let remaining = total - populations.reduce((sum, population) => sum + population, 0);
  let pending = locations.map((_, index) => index).filter((index) => locations[index].fixedPopulation === undefined);
  while (pending.length) {
    const weightTotal = pending.reduce((sum, index) => sum + weights[index], 0);
    if (!Number.isFinite(weightTotal)) throw new Error('Combined estimates are too large');
    const belowFloor = pending.filter((index) => remaining * (weights[index] / weightTotal) < locations[index].minimumPopulation);
    if (belowFloor.length) {
      for (const index of belowFloor) {
        populations[index] = locations[index].minimumPopulation;
        remaining -= populations[index];
      }
      pending = pending.filter((index) => !belowFloor.includes(index));
      continue;
    }
    const shares = pending.map((index) => ({ index, share: remaining * (weights[index] / weightTotal) }));
    for (const { index, share } of shares) populations[index] = Math.floor(share);
    const remainder = remaining - shares.reduce((sum, { index }) => sum + populations[index], 0);
    // Largest remainders avoid handing all rounding leftovers to the last spreadsheet row.
    shares.sort((left, right) => (right.share % 1) - (left.share % 1) || left.index - right.index);
    for (const { index } of shares.slice(0, remainder)) populations[index] += 1;
    remaining = 0;
    break;
  }
  if (remaining !== 0 || populations.reduce((sum, population) => sum + population, 0) !== total) {
    throw new Error('Locations cannot consume the exact regional total with these constraints');
  }
  return populations;
}

export function seededRandom(seed: string): () => number {
  let state = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
