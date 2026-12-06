import { stat } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { queryAll, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { PEAK_SCHEMA_UPGRADE_MESSAGE, TRAINER_PEAK_SCHEMA_VERSION } from '../../../infrastructure/database/trainerPeakSchema';
import { drawPopulationExposure } from './trainer-population-exposure';
import { generatePopulationTrainer, generatePopulationRatings, generatePopulationRoster, normalizedName } from './trainer-population-proposal.service';
import { populationObject } from './trainer-population-proposal.validation';
import { SPECIAL_OWNERSHIP_KINDS } from './trainer-population-proposal.types';
import { refreshPopulationTrainerRatings } from './trainer-population-records';
import { readPopulationSource, readPopulationWorldFingerprint, readPopulationCreatedFingerprint } from './trainer-population.repository';
import { advancePopulationRun, nextPopulationTierId, parsePopulationRun, sealPopulationRun, validatePopulationRun } from './trainer-population-run.service';
import { parsePopulationTierProposal, populationTierTrainerBrief } from './trainer-population-tier.validation';
import { createPopulationTrainers } from './trainer-population-write.repository';
import { PopulationPlanningError, populationDigest } from './trainer-population.validation';
import { planTrainerPopulationFromSource } from './trainer-population.service';
import type { PopulationTierProposal, PopulationTierReceipt, PopulationTierReview, PopulationTierRun } from './trainer-population-worldwide.types';

function reviewCore(review: Omit<PopulationTierReview, 'reviewToken'>): object {
  return { version: review.version, mode: review.mode, proposal: review.proposal, run: review.run, target: review.target, before: review.before };
}

export function parsePopulationTierReview(value: unknown): PopulationTierReview {
  const record = populationObject(value, 'Tier review', ['version', 'mode', 'proposal', 'run', 'target', 'before', 'changes', 'warnings', 'reviewToken']);
  if (record.version !== 1 || record.mode !== 'worldwide-tier-review'
    || typeof record.reviewToken !== 'string' || !/^[a-f0-9]{64}$/.test(record.reviewToken)) {
    throw new PopulationPlanningError(400, 'An exact worldwide tier review is required, not settings or a preview');
  }
  const review = record as unknown as PopulationTierReview;
  if (populationDigest(reviewCore(review)) !== review.reviewToken) throw new PopulationPlanningError(409, 'Tier changed after review; review the edited records again');
  parsePopulationRun(record.run);
  const target = populationObject(record.target, 'Review target', ['databaseFile', 'snapshot', 'fingerprint']);
  if (typeof target.databaseFile !== 'string' || typeof target.snapshot !== 'string' || typeof target.fingerprint !== 'string'
    || !/^[a-f0-9]{64}$/.test(target.fingerprint)) throw new PopulationPlanningError(400, 'Invalid tier review target');
  return review;
}

async function buildTierReview(database: sqlite3.Database, value: unknown, refreshRatings: boolean): Promise<PopulationTierReview> {
  const header = populationObject(value, 'Tier proposal', ['version', 'mode', 'status', 'proposalId', 'tierId', 'plan', 'trainers', 'exposures', 'run']);
  const { run, plan, source, fingerprint } = await validatePopulationRun(database, header.run ?? header.plan);
  if (nextPopulationTierId(run) !== header.tierId) throw new PopulationPlanningError(409, 'Review/apply the next unconsumed tier, strongest first');
  const proposal = parsePopulationTierProposal(JSON.parse(JSON.stringify(value)) as unknown, plan, source, true);
  proposal.version = 2; proposal.run = run;
  const changes: string[] = [];
  const warnings = new Set<string>();
  const names = new Set(source.trainers.map((trainer) => normalizedName(trainer.fname, trainer.lname)));
  for (const trainer of proposal.trainers) {
    if (source.schemaVersion < TRAINER_PEAK_SCHEMA_VERSION
      && (trainer.profile.estimatedPeakAbility != null || trainer.profile.estimatedPeakAbilityYear != null)) {
      throw new PopulationPlanningError(409, PEAK_SCHEMA_UPGRADE_MESSAGE);
    }
    refreshPopulationTrainerRatings(trainer, refreshRatings, changes);
    trainer.notices = [];
    const name = normalizedName(trainer.profile.fname, trainer.profile.lname);
    if (names.has(name)) trainer.notices.push('Duplicate name: inspect identity before approval.');
    names.add(name);
    if (SPECIAL_OWNERSHIP_KINDS.some((kind) => trainer.specialOwnership[kind] > 0)) trainer.notices.push('Exceptional ownership: inspect special Pokemon before approval.');
    trainer.notices.forEach((notice) => warnings.add(notice));
  }
  parsePopulationTierProposal(proposal, plan, source);
  if (await readPopulationWorldFingerprint(database) !== fingerprint) throw new PopulationPlanningError(409, 'Save changed during tier review');
  const content: Omit<PopulationTierReview, 'reviewToken'> = { version: 1, mode: 'worldwide-tier-review', proposal, run,
    target: { databaseFile: source.databaseFile, snapshot: populationDigest(source), fingerprint },
    before: planTrainerPopulationFromSource(source).inspection, changes, warnings: [...warnings] };
  return { ...content, reviewToken: populationDigest(reviewCore(content)) };
}

export async function reviewPopulationTier(database: sqlite3.Database, value: unknown): Promise<PopulationTierReview> {
  if (value && typeof value === 'object' && 'mode' in value && value.mode === 'worldwide-tier-review') {
    const edited = populationObject(value, 'Edited tier review', ['version', 'mode', 'proposal', 'run', 'target', 'before', 'changes', 'warnings', 'reviewToken']);
    // Explicit re-review discards the old approval token and rebuilds all reports/derived values.
    return buildTierReview(database, edited.proposal, true);
  }
  return buildTierReview(database, value, true);
}

export async function retargetPopulationTierReview(database: sqlite3.Database, value: unknown): Promise<PopulationTierReview> {
  const review = parsePopulationTierReview(value);
  if (await readPopulationWorldFingerprint(database) !== review.target.fingerprint) {
    throw new PopulationPlanningError(409, 'Target is not full-world equivalent to the reviewed source; do not relabel the copy proposal');
  }
  const source = await readPopulationSource(database);
  const { runToken: _previous, ...content } = review.run;
  const run = sealPopulationRun({ ...content, targetDatabaseFile: source.databaseFile });
  return buildTierReview(database, { ...review.proposal, run }, false);
}

export interface PopulationTierApplication {
  mode: 'worldwide-tier-application';
  receipt: PopulationTierReceipt;
  run: PopulationTierRun;
}

export async function applyPopulationTierReview(database: sqlite3.Database, value: unknown, backup: sqlite3.Database,
  persistEvidence?: (application: PopulationTierApplication) => Promise<void>): Promise<PopulationTierApplication> {
  const review = parsePopulationTierReview(value);
  const backupSource = await readPopulationSource(backup);
  const targetSource = await readPopulationSource(database);
  if (!backupSource.databaseFile || !targetSource.databaseFile) throw new PopulationPlanningError(409, 'Apply requires file-backed target and backup');
  const [targetFile, backupFile] = await Promise.all([stat(targetSource.databaseFile), stat(backupSource.databaseFile)]);
  if (JSON.stringify(await queryAll(backup, 'PRAGMA integrity_check')) !== JSON.stringify([{ integrity_check: 'ok' }])
    || (await queryAll(backup, 'PRAGMA foreign_key_check')).length > 0) throw new PopulationPlanningError(409, 'Backup integrity/foreign-key checks failed');
  if ((targetFile.dev === backupFile.dev && targetFile.ino === backupFile.ino)
    || await readPopulationWorldFingerprint(backup) !== review.target.fingerprint) {
    throw new PopulationPlanningError(409, 'A separate, verified backup matching the reviewed target is required');
  }
  await runStatement(database, 'PRAGMA foreign_keys = ON');
  return runInTransaction(database, async () => {
    const current = await buildTierReview(database, review.proposal, false);
    if (current.reviewToken !== review.reviewToken) throw new PopulationPlanningError(409, 'Target or derived values changed; obtain a fresh exact review');
    const created = await createPopulationTrainers(database, current.proposal.trainers);
    const content: Omit<PopulationTierReceipt, 'receiptToken'> = { version: 1, mode: 'worldwide-tier-receipt',
      runId: current.run.runId, tierId: current.proposal.tierId, proposalId: current.proposal.proposalId,
      reviewToken: current.reviewToken, beforeFingerprint: current.target.fingerprint,
      afterFingerprint: await readPopulationWorldFingerprint(database), recordsFingerprint: await readPopulationCreatedFingerprint(database, created), created };
    const receipt = { ...content, receiptToken: populationDigest(content) };
    const application: PopulationTierApplication = { mode: 'worldwide-tier-application', receipt, run: advancePopulationRun(current.run, receipt) };
    // Write evidence before COMMIT so a filesystem failure also rolls back. Progression verifies the actual after-state, not file existence.
    await persistEvidence?.(application);
    return application;
  });
}

export async function rerollPopulationTierTrainer(database: sqlite3.Database, value: unknown, trainerKey: string,
  section: 'trainer' | 'ratings' | 'roster'): Promise<PopulationTierReview> {
  const original = parsePopulationTierReview(value);
  const reviewed = await buildTierReview(database, original.proposal, false);
  if (reviewed.reviewToken !== original.reviewToken) throw new PopulationPlanningError(409, 'Review is stale; review again before rerolling');
  const { proposal } = reviewed;
  const trainer = proposal.trainers.find((trainer) => trainer.key === trainerKey);
  const exposure = proposal.exposures.find((exposure) => exposure.trainerKey === trainerKey);
  if (!trainer || !exposure) throw new PopulationPlanningError(400, 'Trainer key is not in this tier');
  const source = await readPopulationSource(database);
  if (section === 'ratings') {
    Object.assign(trainer, generatePopulationRatings(trainer.profile.pwtrRating, trainer.ratingYear));
  } else {
    const nextExposure = drawPopulationExposure(trainer.profile.regionId!, trainer.key, proposal.plan.settings.exposure);
    Object.assign(exposure, nextExposure);
    const brief = populationTierTrainerBrief(proposal.plan, trainer.profile.regionId!, exposure.preferredGenerations);
    const options = { generationPreferenceChance: proposal.plan.settings.pokemon.generationPreferenceChance };
    if (section === 'trainer') {
      const usedNames = new Set([...source.trainers.map((trainer) => normalizedName(trainer.fname, trainer.lname)),
        ...proposal.trainers.filter((other) => other.key !== trainerKey).map((other) => normalizedName(other.profile.fname, other.profile.lname))]);
      Object.assign(trainer, await generatePopulationTrainer(database, source,
        { inspection: proposal.plan.inspection, batch: { regionId: trainer.profile.regionId! } }, brief,
        proposal.plan.inspection.ratingBands.find((band) => band.id === trainer.ratingBandId)!, trainer.ageBand, trainer.key, usedNames, options));
    } else if (section === 'roster') {
      Object.assign(trainer, generatePopulationRoster(trainer.profile, proposal.plan.source.gameDate, brief, trainer.generalRatings, options));
    } else throw new PopulationPlanningError(400, 'Choose trainer, ratings or roster explicitly');
  }
  const next = await buildTierReview(database, proposal, true);
  next.changes.unshift(`${trainerKey}: explicitly rerolled ${section}; other trainer records preserved`);
  return next;
}
