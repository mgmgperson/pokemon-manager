import { lstat, readFile, realpath, stat, writeFile } from 'fs/promises';
import { basename, resolve } from 'path';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../infrastructure/database/sqlite';
import { applyPopulationTierReview, reviewPopulationTier, retargetPopulationTierReview, rerollPopulationTierTrainer } from '../modules/trainers/population/trainer-population-tier-review.service';
import { renderPopulationTierReports } from '../modules/trainers/population/trainer-population-tier-report';

export const trainerTierActions = ['review-tier', 'reroll-tier', 'retarget-tier', 'apply-tier'] as const;
export const trainerTierUsage = [
  'review-tier --database <copy.sqlite> --proposal <tier.json> --output <new-review.json>',
  'reroll-tier --database <same.sqlite> --review <review.json> --trainer-key <key> --section <trainer|ratings|roster> --output <new-review.json>',
  'retarget-tier --database <equivalent-target.sqlite> --review <source-review.json> --output <new-target-review.json>',
  'apply-tier --database <target.sqlite> --review <exact-review.json> --backup <verified-separate.sqlite> --output <new-receipt.json>',
  'Review/reroll/retarget open read-only and export JSON + Markdown + CSV. Apply requires an exact target-bound review and separate matching backup.',
  'Application evidence is written before COMMIT; file existence is not proof of a commit. Continuation verifies receipts against the actual save.',
].join('\n');

async function requireNewFiles(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const exists = await lstat(path).then(() => true, (error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return false;
      throw error;
    });
    if (exists) throw new Error(`Output already exists; no regeneration/overwrite: ${path}`);
  }
}

export async function runTrainerTierCommand(action: string, arguments_: readonly string[]): Promise<void> {
  if (!(trainerTierActions as readonly string[]).includes(action)) throw new Error('Unsupported tier action');
  const inputFlag = action === 'review-tier' ? '--proposal' : '--review';
  const allowed = ['--database', inputFlag, '--output', ...(action === 'apply-tier' ? ['--backup'] : []),
    ...(action === 'reroll-tier' ? ['--trainer-key', '--section'] : [])];
  const options = new Map<string, string>();
  for (let index = 0; index < arguments_.length; index += 2) {
    const flag = arguments_[index]; const value = arguments_[index + 1];
    if (!allowed.includes(flag) || options.has(flag) || !value || value.startsWith('--')) throw new Error(`Unknown, repeated or missing argument: ${flag}`);
    options.set(flag, ['--trainer-key', '--section'].includes(flag) ? value : resolve(value));
  }
  if (allowed.some((flag) => !options.has(flag))) throw new Error(`Required arguments: ${allowed.join(', ')}`);
  const output = options.get('--output')!;
  const prefix = output.replace(/\.json$/i, '');
  const outputs = action === 'apply-tier' ? [output] : [output, `${prefix}.md`, `${prefix}.csv`];
  if (new Set(outputs).size !== outputs.length) throw new Error('--output must have a distinct JSON filename');
  await requireNewFiles(outputs);
  const inputFile = options.get(inputFlag)!;
  if ((await stat(inputFile)).size > 256 * 1024 * 1024) throw new Error('Tier input exceeds the 256 MiB file bound');
  const input: unknown = JSON.parse(await readFile(inputFile, 'utf8'));
  const database = await openDatabase(await realpath(options.get('--database')!), action === 'apply-tier' ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    if (action === 'apply-tier') {
      const backup = await openDatabase(await realpath(options.get('--backup')!), sqlite3.OPEN_READONLY);
      try {
        const application = await applyPopulationTierReview(database, input, backup, async (evidence) => {
          await writeFile(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
        });
        process.stdout.write(`${JSON.stringify({ mode: application.mode, output, created: application.receipt.created.length,
          nextPlanInput: output, note: 'Use this application evidence as --plan for the next explicitly authorized tier.' })}\n`);
      } finally { await closeDatabase(backup); }
    } else {
      const section = options.get('--section');
      if (action === 'reroll-tier' && section !== 'trainer' && section !== 'ratings' && section !== 'roster') throw new Error('Choose trainer, ratings or roster');
      const review = action === 'review-tier' ? await reviewPopulationTier(database, input)
        : action === 'retarget-tier' ? await retargetPopulationTierReview(database, input)
          : await rerollPopulationTierTrainer(database, input, options.get('--trainer-key')!, section as 'trainer' | 'ratings' | 'roster');
      const report = renderPopulationTierReports(review, basename(output));
      await writeFile(output, `${JSON.stringify(review, null, 2)}\n`, { flag: 'wx' });
      await writeFile(`${prefix}.md`, report.markdown, { flag: 'wx' });
      await writeFile(`${prefix}.csv`, report.csv, { flag: 'wx' });
      process.stdout.write(`${JSON.stringify({ mode: action, outputs, reviewToken: review.reviewToken, writes: false })}\n`);
    }
  } finally { await closeDatabase(database); }
}
