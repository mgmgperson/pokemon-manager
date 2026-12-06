import { createHash } from 'crypto';
import { readFile, realpath } from 'fs/promises';
import { resolve } from 'path';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../infrastructure/database/sqlite';
import { planTrainerPopulation } from '../modules/trainers/population/trainer-population.service';
import { readPopulationSource, readPopulationNamePools } from '../modules/trainers/population/trainer-population.repository';
import { planWorldwidePopulationFromSource } from '../modules/trainers/population/trainer-population-worldwide.service';

const usage = [
  'npx ts-node src/bin/plan-trainer-population.ts --database <existing-copy.sqlite> [--settings <planning-input.json>]',
  'npx ts-node src/bin/plan-trainer-population.ts --mode worldwide --database <existing-copy.sqlite> --names <names.sqlite> --settings <worldwide-settings.json>',
  'Read-only planning; JSON goes to stdout. No trainers generated, corrections applied, or default save selected.',
].join('\n');

async function main(): Promise<void> {
  let databasePath: string | undefined;
  let settingsPath: string | undefined;
  let namesPath: string | undefined;
  let mode: string | undefined;
  for (let index = 2; index < process.argv.length; index += 2) {
    const argument = process.argv[index];
    const value = process.argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${argument} requires a value`);
    if (argument === '--database' && databasePath === undefined) databasePath = resolve(value);
    else if (argument === '--settings' && settingsPath === undefined) settingsPath = resolve(value);
    else if (argument === '--names' && namesPath === undefined) namesPath = resolve(value);
    else if (argument === '--mode' && mode === undefined && value === 'worldwide') mode = value;
    else throw new Error(`Unknown or repeated argument: ${argument}`);
  }
  if (!databasePath) throw new Error('--database is required; there is no default save');
  if (mode === 'worldwide' ? !settingsPath || !namesPath : namesPath !== undefined) {
    throw new Error('Worldwide mode requires explicit --settings and --names; --names is only supported in worldwide mode');
  }
  const settings: unknown = settingsPath ? JSON.parse(await readFile(settingsPath, 'utf8')) : {};
  const database = await openDatabase(databasePath, sqlite3.OPEN_READONLY);
  try {
    if (mode === 'worldwide') {
      const namesFile = await realpath(namesPath!);
      const digest = async (): Promise<string> => createHash('sha256').update(await readFile(namesFile)).digest('hex');
      const before = await digest();
      const names = await openDatabase(namesFile, sqlite3.OPEN_READONLY);
      try {
        const pools = await readPopulationNamePools(names);
        if (before !== await digest()) throw new Error('Names reference changed during inspection; retry with a stable copy');
        const plan = planWorldwidePopulationFromSource(await readPopulationSource(database), settings, { file: namesFile, sha256: before, pools });
        process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      } finally {
        await closeDatabase(names);
      }
    } else {
      process.stdout.write(`${JSON.stringify(await planTrainerPopulation(database, settings), null, 2)}\n`);
    }
  } finally {
    await closeDatabase(database);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Population planning failed'}\n${usage}\n`);
  process.exitCode = 1;
});
