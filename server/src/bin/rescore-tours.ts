import { mkdir, realpath } from 'fs/promises';
import { resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../infrastructure/database/sqlite';
import { createVerifiedBackup } from '../infrastructure/database/verifiedBackup';
import { makeWorkingCopy } from '../modules/competitions/tours/season-tour-run';
import { rescoreGeneratedTours, type RescoredTour } from '../modules/competitions/tours/tour-rescore';
import type { TourRecord } from '../modules/competitions/tours/tour.validation';

const USAGE = `Redraws the scores of every generated tour. The same seed gives the same scores.
  rescore-tours --database <save.sqlite> --seed <text> --out <new dir>       tries it on a copy
  rescore-tours --database <save.sqlite> --seed <text> --backup <new file>   changes the save`;

/** Share of series ending 5-4, 5-3, 5-2, 5-1 and 5-0. */
function seriesSpread(records: readonly TourRecord[]): string {
  const losses = records.flatMap((record) => record.series.map(({ wins_a, wins_b }) => Math.min(wins_a, wins_b)));
  return [4, 3, 2, 1, 0]
    .map((wins) => `5-${String(wins)} ${((100 * losses.filter((lost) => lost === wins).length) / losses.length).toFixed(0)}%`)
    .join(', ');
}

function report(tours: readonly RescoredTour[]): string {
  return [
    `Rescored ${String(tours.length)} tours.`,
    `Before: ${seriesSpread(tours.map((tour) => tour.before))}`,
    `After:  ${seriesSpread(tours.map((tour) => tour.after))}\n`,
  ].join('\n');
}

async function withDatabase<T>(path: string, mode: number, work: (database: sqlite3.Database) => Promise<T>): Promise<T> {
  const database = await openDatabase(path, mode);
  try {
    return await work(database);
  } finally {
    await closeDatabase(database);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      database: { type: 'string' },
      seed: { type: 'string' },
      out: { type: 'string' },
      backup: { type: 'string' },
    },
  });
  const { database, seed, out, backup } = values;
  if (!database || !seed || Boolean(out) === Boolean(backup)) throw new Error(USAGE);
  const save = await realpath(resolve(database));
  let target = save;
  if (out) {
    await mkdir(out, { recursive: true });
    target = await withDatabase(save, sqlite3.OPEN_READONLY, (source) => makeWorkingCopy(source, save, out));
  }
  const tours = await withDatabase(target, sqlite3.OPEN_READWRITE, async (selected) => {
    if (backup) await createVerifiedBackup(selected, resolve(backup));
    return rescoreGeneratedTours(selected, seed);
  });
  process.stdout.write(`${report(tours)}${target}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
