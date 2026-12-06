import type { ActivePopulationProposalInput, PopulationTrainerProposal } from './trainer-population-proposal.types';
import type { PopulationSource } from './trainer-population.repository';
import type { PopulationPlan, PopulationPlanningInput } from './trainer-population.types';
import type { PopulationApplyResult } from './trainer-population-review.types';

export interface WorldwidePopulationSettings {
  planning: Required<Pick<PopulationPlanningInput, 'regionWeights' | 'ageTargets'>>;
  allocationSeed: string;
  ageRatingBias: number;
  nameGender: ActivePopulationProposalInput['nameGender'];
  pokemon: Omit<ActivePopulationProposalInput['pokemon'], 'generations'> & { generationPreferenceChance: number };
  exposure: {
    nativeGenerations: Array<{ regionId: number; generation: number }>;
    additionalRegionCountPercentages: [number, number, number];
  };
}

export interface PopulationNamePool {
  kind: 'F' | 'S';
  country: string;
  gender: 'M' | 'F';
  usable: number;
  invalid: number;
}

export interface PopulationNamingPreparation {
  corrections: Array<{
    regionId: number;
    regionName: string;
    kind: 'F' | 'S';
    before: PopulationSource['nameFrequencies'];
    after: Array<{ country: string; frequency: number }>;
  }>;
  issuesBefore: string[];
  issuesAfter: string[];
}

export interface PopulationTierAllocation {
  id: string;
  minimum: number;
  maximumExclusive: number;
  additionTarget: number;
  allocations: Array<{ regionId: number; ratingBandId: string; ageBandIndex: number; count: number }>;
}

export interface WorldwidePopulationPlan {
  version: 1;
  mode: 'worldwide-planning-only';
  planId: string;
  source: { snapshot: string; databaseFile: string; gameDate: string; namesFile: string; namesSha256: string };
  settings: WorldwidePopulationSettings;
  inspection: PopulationPlan['inspection'];
  regionalTargets: NonNullable<PopulationPlan['regionalTargets']>;
  ageTargets: NonNullable<PopulationPlan['ageTargets']>;
  tiers: PopulationTierAllocation[];
  readiness: { readyForGeneration: boolean; blockers: string[]; naming: PopulationNamingPreparation };
}

export interface PopulationRosterExposure {
  trainerKey: string;
  homeRegionId: number;
  additionalRegionIds: number[];
  preferredGenerations: number[];
}

export interface PopulationTierProposal {
  version: 1 | 2;
  mode: 'worldwide-tier-preview';
  status: 'complete';
  proposalId: string;
  tierId: string;
  plan: WorldwidePopulationPlan;
  trainers: PopulationTrainerProposal[];
  exposures: PopulationRosterExposure[];
  run?: PopulationTierRun;
}

export interface PopulationTierReceipt {
  version: 1;
  mode: 'worldwide-tier-receipt';
  runId: string;
  tierId: string;
  proposalId: string;
  reviewToken: string;
  beforeFingerprint: string;
  afterFingerprint: string;
  recordsFingerprint: string;
  created: PopulationApplyResult['created'];
  receiptToken: string;
}

export interface PopulationTierRun {
  version: 1;
  mode: 'worldwide-population-run';
  runId: string;
  plan: WorldwidePopulationPlan;
  targetDatabaseFile: string;
  initialFingerprint: string;
  applications: PopulationTierReceipt[];
  runToken: string;
}

export interface PopulationTierReview {
  version: 1;
  mode: 'worldwide-tier-review';
  proposal: PopulationTierProposal;
  run: PopulationTierRun;
  target: { databaseFile: string; snapshot: string; fingerprint: string };
  before: PopulationPlan['inspection'];
  changes: string[];
  warnings: string[];
  reviewToken: string;
}
