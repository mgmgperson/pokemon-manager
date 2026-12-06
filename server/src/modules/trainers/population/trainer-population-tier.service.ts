import { randomUUID } from 'crypto';
import sqlite3 from 'sqlite3';
import { drawPopulationExposure } from './trainer-population-exposure';
import { generatePopulationTrainer, normalizedName } from './trainer-population-proposal.service';
import { parsePopulationTierProposal, populationTierTrainerBrief, projectedPopulationTierRanks } from './trainer-population-tier.validation';
import { PopulationPlanningError } from './trainer-population.validation';
import { nextPopulationTierId, validatePopulationRun } from './trainer-population-run.service';
import type { PopulationTierProposal } from './trainer-population-worldwide.types';

export function validatePopulationTierPlan(database: sqlite3.Database, value: unknown): ReturnType<typeof validatePopulationRun> {
  return validatePopulationRun(database, value);
}

export async function createPopulationTierProposal(database: sqlite3.Database, value: unknown, tierId: string,
  onProgress?: (completed: number, total: number) => void): Promise<PopulationTierProposal> {
  const { plan, source, run } = await validatePopulationTierPlan(database, value);
  const tier = plan.tiers.find((tier) => tier.id === tierId);
  if (!tier || tier.additionTarget === 0) throw new PopulationPlanningError(400, 'Choose a non-empty tier from the frozen worldwide plan');
  if (nextPopulationTierId(run) !== tierId) throw new PopulationPlanningError(409, 'Generate the next unconsumed tier, strongest first');
  const proposalId = randomUUID();
  const trainers: PopulationTierProposal['trainers'] = [];
  const exposures: PopulationTierProposal['exposures'] = [];
  const usedNames = new Set(source.trainers.map((trainer) => normalizedName(trainer.fname, trainer.lname)));
  // Region contexts contain no new allocation: quotas come exclusively from the frozen cells.
  const regionalPlans = new Map([...new Set(tier.allocations.map((cell) => cell.regionId))].map((regionId) => [regionId,
    { inspection: plan.inspection, batch: { regionId } },
  ]));
  try {
    for (const cell of tier.allocations) {
      const ratingBand = plan.inspection.ratingBands.find((band) => band.id === cell.ratingBandId)!;
      const ageBand = plan.ageTargets.bands[cell.ageBandIndex];
      for (let index = 0; index < cell.count; index += 1) {
        const key = `${proposalId}:${trainers.length + 1}`;
        const exposure = drawPopulationExposure(cell.regionId, key, plan.settings.exposure);
        const brief = populationTierTrainerBrief(plan, cell.regionId, exposure.preferredGenerations);
        trainers.push(await generatePopulationTrainer(database, source, regionalPlans.get(cell.regionId)!, brief, ratingBand, ageBand, key, usedNames,
          { generationPreferenceChance: plan.settings.pokemon.generationPreferenceChance }));
        exposures.push(exposure);
        onProgress?.(trainers.length, tier.additionTarget);
      }
    }
    // The reference estimate can differ from the authored world's actual ranking.
    const currentRanks = projectedPopulationTierRanks(source, trainers);
    for (const trainer of trainers) {
      trainer.profile.peakRank = Math.min(trainer.profile.peakRank!, currentRanks.get(trainer.profile.pwtrRating!)!);
    }
    const proposal = parsePopulationTierProposal({ version: 2, mode: 'worldwide-tier-preview', status: 'complete', proposalId,
      tierId, plan, trainers, exposures, run }, plan, source);
    await validatePopulationTierPlan(database, run);
    return proposal;
  } catch (error) {
    throw new PopulationPlanningError(409, `Tier ${tierId} failed after ${trainers.length}/${tier.additionTarget} trainers; no complete artifact or save writes. ${error instanceof Error ? error.message : 'Generation failed'}`);
  }
}
