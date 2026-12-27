import { readFile, writeFile } from 'fs/promises';
import { resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, runInTransaction } from '../infrastructure/database/sqlite';
import { createVerifiedBackup } from '../infrastructure/database/verifiedBackup';
import { lowerYoungerTrainers, planYoungerTrainers, youngerTrainersCsv, type LoweredTrainer } from '../modules/simulation/growth/younger-trainers';

const USAGE = `Lowers today's ordinary children and their Pokemon to where their age belongs, once.
  younger-trainers --database <save.sqlite> --list <new file.csv>                   writes the list, changes nothing
  younger-trainers --database <save.sqlite> --list <file.csv> --backup <new file>   changes exactly that list`;

function report(lowered: readonly LoweredTrainer[]): string {
  const byAge = [...Map.groupBy(lowered, ({ age }) => Math.floor(age))].sort(([a], [b]) => a - b);
  const average = (group: readonly LoweredTrainer[], measure: (trainer: LoweredTrainer) => number): number =>
    group.reduce((sum, trainer) => sum + measure(trainer), 0) / group.length;
  return [
    `${String(lowered.length)} trainers`,
    'Age  Trainers  Overall        PWTR',
    ...byAge.map(([age, group]) => {
      const overall = average(group, (trainer) => trainer.overall);
      const pwtr = average(group, (trainer) => trainer.pwtr);
      const after = [overall - average(group, ({ points }) => points), pwtr - average(group, ({ pwtrLost }) => pwtrLost)];
      return `${String(age).padEnd(5)}${String(group.length).padEnd(10)}${overall.toFixed(1)} to ${after[0].toFixed(1)}   ${pwtr.toFixed(0)} to ${after[1].toFixed(0)}`;
    }),
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { database: { type: 'string' }, list: { type: 'string' }, backup: { type: 'string' } } });
  if (!values.database || !values.list) throw new Error(USAGE);
  const { backup } = values;
  const list = resolve(values.list);
  const database = await openDatabase(resolve(values.database), backup ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY);
  try {
    if (backup) {
      const reviewed = await readFile(list, 'utf8');
      await createVerifiedBackup(database, resolve(backup));
      const lowered = await runInTransaction(database, () => lowerYoungerTrainers(database, reviewed), { immediate: true });
      process.stdout.write(`Lowered ${report(lowered)}`);
    } else {
      const lowered = await planYoungerTrainers(database);
      await writeFile(list, youngerTrainersCsv(lowered), { flag: 'wx' });
      process.stdout.write(`Would lower ${report(lowered)}${list}\n`);
    }
  } finally {
    await closeDatabase(database);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
