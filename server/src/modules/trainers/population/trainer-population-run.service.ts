import { createHash } from 'crypto';
import { readFile, realpath } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { getNamesDatabase } from '../../../infrastructure/database/namesDatabase';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { populationObject, populationNumber } from './trainer-population-proposal.validation';
import { readPopulationSource, readPopulationNamePools, readPopulationWorldFingerprint, readPopulationCreatedFingerprint,
  type PopulationSource } from './trainer-population.repository';
import { planWorldwidePopulationFromSource } from './trainer-population-worldwide.service';
import { PopulationPlanningError, orderedPopulationJson, populationDigest } from './trainer-population.validation';
import type { PopulationTierReceipt, PopulationTierRun, WorldwidePopulationPlan } from './trainer-population-worldwide.types';

function hash(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }

export function sealPopulationRun(run: Omit<PopulationTierRun, 'runToken'>): PopulationTierRun {
  return { ...run, runToken: populationDigest(run) };
}

export function parsePopulationRun(value: unknown): PopulationTierRun {
  const record = populationObject(value, 'Worldwide run', ['version', 'mode', 'runId', 'plan', 'targetDatabaseFile', 'initialFingerprint', 'applications', 'runToken']);
  const { runToken, ...content } = record;
  if (record.version !== 1 || record.mode !== 'worldwide-population-run' || !hash(record.runId) || !hash(record.initialFingerprint)
    || typeof record.targetDatabaseFile !== 'string' || !record.targetDatabaseFile || !Array.isArray(record.applications)
    || record.applications.length > 6 || runToken !== populationDigest(content)) throw new PopulationPlanningError(400, 'Invalid or changed worldwide run');
  const plan = populationObject(record.plan, 'World plan', ['version', 'mode', 'source', 'settings', 'inspection', 'regionalTargets', 'ageTargets', 'tiers', 'readiness', 'planId']);
  if (!hash(plan.planId) || record.runId !== populationDigest({ planId: plan.planId, initialFingerprint: record.initialFingerprint })) {
    throw new PopulationPlanningError(400, 'Run identity does not match its original plan/basis');
  }
  let previous = record.initialFingerprint;
  const ids = new Set<number>();
  for (const value of record.applications) {
    const receipt = populationObject(value, 'Tier receipt', ['version', 'mode', 'runId', 'tierId', 'proposalId', 'reviewToken', 'beforeFingerprint', 'afterFingerprint', 'recordsFingerprint', 'created', 'receiptToken']);
    const { receiptToken, ...receiptContent } = receipt;
    if (receipt.version !== 1 || receipt.mode !== 'worldwide-tier-receipt' || receipt.runId !== record.runId || typeof receipt.tierId !== 'string'
      || typeof receipt.proposalId !== 'string' || !hash(receipt.reviewToken) || !hash(receipt.afterFingerprint) || !hash(receipt.recordsFingerprint)
      || receipt.beforeFingerprint !== previous || receiptToken !== populationDigest(receiptContent) || !Array.isArray(receipt.created) || receipt.created.length === 0) {
      throw new PopulationPlanningError(400, 'Invalid, changed or out-of-order tier receipt');
    }
    const keys = new Set<string>();
    const ratings = new Set<number>();
    const pokemon = new Set<number>();
    for (const value of receipt.created) {
      const created = populationObject(value, 'Created ids', ['key', 'trainerId', 'ratingId', 'pokemonIds']);
      const trainerId = populationNumber(created.trainerId, 'Created trainer', 1, Number.MAX_SAFE_INTEGER, true);
      const ratingId = populationNumber(created.ratingId, 'Created rating', 1, Number.MAX_SAFE_INTEGER, true);
      if (typeof created.key !== 'string' || !created.key.startsWith(`${receipt.proposalId}:`) || keys.has(created.key)
        || ids.has(trainerId) || ratings.has(ratingId) || !Array.isArray(created.pokemonIds) || created.pokemonIds.length < 6 || created.pokemonIds.length > 24) {
        throw new PopulationPlanningError(400, 'Receipt keys/ids must be distinct complete records');
      }
      keys.add(created.key); ids.add(trainerId); ratings.add(ratingId);
      for (const id of created.pokemonIds) {
        const pokemonId = populationNumber(id, 'Created Pokemon', 1, Number.MAX_SAFE_INTEGER, true);
        if (pokemon.has(pokemonId)) throw new PopulationPlanningError(400, 'Duplicate receipt Pokemon id');
        pokemon.add(pokemonId);
      }
    }
    previous = receipt.afterFingerprint;
  }
  return record as unknown as PopulationTierRun;
}

export function nextPopulationTierId(run: PopulationTierRun): string | null {
  const tiers = run.plan.tiers.filter((tier) => tier.additionTarget > 0);
  if (run.applications.some((receipt, index) => receipt.tierId !== tiers[index]?.id || receipt.created.length !== tiers[index].additionTarget)) {
    throw new PopulationPlanningError(409, 'Receipts must consume each complete tier once, strongest first');
  }
  return tiers[run.applications.length]?.id ?? null;
}

export async function validatePopulationRun(database: sqlite3.Database, value: unknown): Promise<{ run: PopulationTierRun; plan: WorldwidePopulationPlan; source: PopulationSource; fingerprint: string }> {
  if (value && typeof value === 'object' && 'mode' in value && value.mode === 'worldwide-tier-application') {
    const application = populationObject(value, 'Tier application evidence', ['mode', 'receipt', 'run']);
    const run = parsePopulationRun(application.run);
    if (!run.applications.length || application.receipt === undefined
      || orderedPopulationJson(application.receipt) !== orderedPopulationJson(run.applications[run.applications.length - 1])) {
      throw new PopulationPlanningError(400, 'Application evidence does not match its last receipt');
    }
    return validatePopulationRun(database, run);
  }
  const supplied = value && typeof value === 'object' && 'mode' in value && value.mode === 'worldwide-population-run' ? parsePopulationRun(value) : null;
  const root = populationObject(supplied?.plan ?? value, 'Worldwide plan', ['version', 'mode', 'source', 'settings', 'inspection', 'regionalTargets', 'ageTargets', 'tiers', 'readiness', 'planId']);
  const source = await readPopulationSource(database);
  const fingerprint = await readPopulationWorldFingerprint(database);
  if (supplied && (supplied.targetDatabaseFile !== source.databaseFile
    || fingerprint !== (supplied.applications[supplied.applications.length - 1]?.afterFingerprint ?? supplied.initialFingerprint))) {
    throw new PopulationPlanningError(409, 'Run is stale or belongs to another target save; review/rebind explicitly');
  }
  for (const receipt of supplied?.applications ?? []) {
    if (await readPopulationCreatedFingerprint(database, receipt.created) !== receipt.recordsFingerprint) throw new PopulationPlanningError(409, 'Previously applied tier records changed');
  }
  const names = await getNamesDatabase();
  const databases = await queryAll<{ name: string; file: string }>(names, 'PRAGMA database_list');
  const file = await realpath(databases.find((database) => database.name === 'main')!.file);
  const digest = async (): Promise<string> => createHash('sha256').update(await readFile(file)).digest('hex');
  const sha256 = await digest();
  const pools = await readPopulationNamePools(names);
  if (sha256 !== await digest()) throw new PopulationPlanningError(409, 'Names reference changed during inspection');
  const createdIds = new Set(supplied?.applications.flatMap((receipt) => receipt.created.map((record) => record.trainerId)) ?? []);
  const originalSource: PopulationSource = { ...source, trainers: source.trainers.filter((trainer) => !createdIds.has(trainer.id)) };
  // A run's target may change only through explicit full-world-equivalent review rebinding; the original plan is never relabeled.
  if (supplied) originalSource.databaseFile = supplied.plan.source.databaseFile;
  const plan = planWorldwidePopulationFromSource(originalSource, root.settings, { file, sha256, pools });
  if (orderedPopulationJson(root) !== orderedPopulationJson(plan)) throw new PopulationPlanningError(409, 'Worldwide plan is stale, changed or belongs to a different save/reference');
  if (!plan.readiness.readyForGeneration) throw new PopulationPlanningError(409, plan.readiness.blockers.join(' '));
  const run = supplied ?? sealPopulationRun({ version: 1, mode: 'worldwide-population-run', plan,
    runId: populationDigest({ planId: plan.planId, initialFingerprint: fingerprint }), targetDatabaseFile: source.databaseFile,
    initialFingerprint: fingerprint, applications: [] });
  nextPopulationTierId(run);
  if (await readPopulationWorldFingerprint(database) !== fingerprint) throw new PopulationPlanningError(409, 'Save changed during run validation');
  return { run, plan, source, fingerprint };
}

export function advancePopulationRun(run: PopulationTierRun, receipt: PopulationTierReceipt): PopulationTierRun {
  const { runToken: _previous, ...content } = run;
  return sealPopulationRun({ ...content, applications: [...run.applications, receipt] });
}
