import { createHash } from 'crypto';
import type { PopulationSource } from './trainer-population.repository';
import { chooseWeighted, pairPopulationCounts } from './trainer-population-allocation';
import { preparePopulationNaming } from './trainer-population-naming';
import { planTrainerPopulationFromSource } from './trainer-population.service';
import { PopulationPlanningError } from './trainer-population.validation';
import { parseWorldwidePopulationSettings } from './trainer-population-worldwide.validation';
import type { PopulationNamePool, PopulationTierAllocation, WorldwidePopulationPlan } from './trainer-population-worldwide.types';

const REVIEW_TIERS = [[3600, 3800], [3400, 3600], [3300, 3400], [3200, 3300], [3100, 3200], [3000, 3100]] as const;

// Only allocation draws are seeded; this does not promise seeded trainer/roster generation.
function allocationRandom(seed: string): () => number {
  let draw = 0;
  return () => createHash('sha256').update(`${seed}:${draw++}`).digest().readUInt32BE(0) / 0x100000000;
}

export function planWorldwidePopulationFromSource(source: PopulationSource, value: unknown,
  names: { file: string; sha256: string; pools: readonly PopulationNamePool[] }): WorldwidePopulationPlan {
  const settings = parseWorldwidePopulationSettings(value);
  const plan = planTrainerPopulationFromSource(source, settings.planning);
  const { inspection, regionalTargets, ageTargets } = plan;
  if (!inspection.protection.ready) throw new PopulationPlanningError(409, 'Resolve the protected top-200 membership/tie before worldwide allocation');
  if (!regionalTargets || !ageTargets) throw new PopulationPlanningError(400, 'Worldwide regional and age totals are required');
  const total = inspection.referenceProjection.additions;
  if (ageTargets.invalidBirthdates > 0 || ageTargets.outsideBands > 0 || ageTargets.bands.some((band) => band.excess > 0)
    || ageTargets.bands.reduce((sum, band) => sum + band.deficit, 0) !== total) {
    throw new PopulationPlanningError(409, 'Existing unknown/out-of-band ages or age excesses prevent exact worldwide age targets; preserve them and review the plan');
  }
  const tiers: PopulationTierAllocation[] = REVIEW_TIERS.map(([minimum, maximumExclusive]) => ({
    id: `pwtr_${minimum}_${maximumExclusive}`, minimum, maximumExclusive, additionTarget: 0, allocations: [],
  }));
  for (const band of inspection.ratingBands.filter((band) => band.eligibleAdditions > 0)) {
    if (!tiers.some((tier) => band.minimum >= tier.minimum && band.generationMaximumExclusive! <= tier.maximumExclusive)) {
      throw new PopulationPlanningError(409, `Eligible band ${band.id} lies outside or crosses the six approved tiers; review the plan`);
    }
  }
  const random = allocationRandom(settings.allocationSeed);
  const pairs = pairPopulationCounts(inspection,
    inspection.ratingBands.map((band) => ({ bandId: band.id, count: band.eligibleAdditions })),
    ageTargets.bands.map((band) => ({ ...band, count: band.deficit })), settings.ageRatingBias, random);
  const remaining = new Map(inspection.ratingBands.map((band) => [band.id,
    regionalTargets.map((region) => ({ regionId: region.regionId, count: region.bands.find((target) => target.bandId === band.id)!.additionTarget })),
  ]));
  const cells = new Map<string, PopulationTierAllocation['allocations'][number]>();
  for (const { ratingBand, ageBand } of pairs) {
    const tier = tiers.find((tier) => ratingBand.minimum >= tier.minimum && ratingBand.generationMaximumExclusive! <= tier.maximumExclusive)!;
    const regions = remaining.get(ratingBand.id)!;
    const chosen = chooseWeighted(regions, regions.map((region) => region.count), random);
    chosen.count -= 1;
    const ageBandIndex = ageTargets.bands.findIndex((band) => band.minimum === ageBand.minimum && band.maximum === ageBand.maximum);
    const key = `${chosen.regionId}:${ratingBand.id}:${ageBandIndex}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { regionId: chosen.regionId, ratingBandId: ratingBand.id, ageBandIndex, count: 0 };
      cells.set(key, cell);
      tier.allocations.push(cell);
    }
    cell.count += 1;
    tier.additionTarget += 1;
  }
  if ([...remaining.values()].some((regions) => regions.some((region) => region.count !== 0))) {
    throw new PopulationPlanningError(409, 'Worldwide regional allocation did not reconcile');
  }
  const naming = preparePopulationNaming(source, names.pools);
  const blockers = [
    ...inspection.regions.flatMap((region) => region.issues.filter((issue) => issue !== 'Regional forename/surname weights are incomplete.')
      .map((issue) => `${region.name}: ${issue}`)),
    ...naming.issuesAfter,
  ];
  if (naming.corrections.length > 0) blockers.push('Naming corrections are proposed only: separately approve/apply them and refresh this plan before generation.');
  if (inspection.activeWithoutRegion > 0 || inspection.counts.activeUnrated > 0 || inspection.counts.activeInvalidPwtr > 0 || inspection.counts.unknownStatus > 0) {
    blockers.push('Unknown region/status or missing/invalid active PWTR needs author review before generation.');
  }
  const content: Omit<WorldwidePopulationPlan, 'planId'> = {
    version: 1, mode: 'worldwide-planning-only',
    source: { snapshot: inspection.snapshot, databaseFile: inspection.databaseFile, gameDate: inspection.gameDate, namesFile: names.file, namesSha256: names.sha256 },
    settings, inspection, regionalTargets, ageTargets, tiers,
    readiness: { readyForGeneration: blockers.length === 0, blockers, naming },
  };
  return { ...content, planId: createHash('sha256').update(JSON.stringify(content)).digest('hex') };
}
