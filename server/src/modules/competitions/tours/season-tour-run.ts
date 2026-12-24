import { copyFile, mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import sqlite3 from 'sqlite3';
import { companionFolder, saveCompanions } from '../../../infrastructure/database/saveCompanions';
import { closeDatabase, openDatabase, queryAll } from '../../../infrastructure/database/sqlite';
import { createVerifiedBackup } from '../../../infrastructure/database/verifiedBackup';
import { readTitleState } from '../title-history/title-history.repository';
import type { SeasonTour } from './season-events';
import { importPlannedTour, type ImportedTour } from './season-tour-import';
import type { PlannedTour, SeasonPerson } from './season-tour-plan';

// One import run shared by the season-file script and the tour batch screen.

export const sourceKey = (tour: SeasonTour): string => `${tour.file}:${String(tour.line)}`;

export function readPeople(database: sqlite3.Database): Promise<SeasonPerson[]> {
  return queryAll<SeasonPerson>(
    database,
    "SELECT id, COALESCE(fname,'') AS fname, COALESCE(lname,'') AS lname, COALESCE(peak_rating, pwtr_rating) AS peak FROM trainer",
  );
}

/** Copies the save and the files kept beside it, re-keyed for the copy's save identity. */
export async function makeWorkingCopy(
  source: sqlite3.Database,
  sourcePath: string,
  out: string,
): Promise<string> {
  const copyPath = join(out, 'save-copy.sqlite');
  await createVerifiedBackup(source, copyPath);
  const sourceKey = (await readTitleState(source)).saveKey;
  const copy = await openDatabase(copyPath, sqlite3.OPEN_READONLY);
  const copyKey = await readTitleState(copy)
    .then((state) => state.saveKey)
    .finally(() => closeDatabase(copy));
  const folder = companionFolder(copyPath);
  await mkdir(folder, { recursive: true });
  for (const { path, suffix } of await saveCompanions(sourcePath, sourceKey)) {
    await copyFile(path, join(folder, `${copyKey}${suffix}`));
  }
  // The unfinished history also names its save inside the file.
  const sidecar = join(folder, `${copyKey}.json`);
  const saved = JSON.parse(await readFile(sidecar, 'utf8')) as {
    history: { draft: { saveKey: string } };
  };
  saved.history.draft.saveKey = copyKey;
  await writeFile(sidecar, JSON.stringify(saved));
  return copyPath;
}

/** When either trainer's latest tour in this run ended, so the next one starts after it. */
function latestEnd(lastEnd: ReadonlyMap<number, string>, entry: PlannedTour): string | undefined {
  const ends = [lastEnd.get(entry.holderId), lastEnd.get(entry.challengerId)];
  return ends
    .filter((date) => date !== undefined)
    .sort((a, b) => a.localeCompare(b))
    .at(-1);
}

function recordEnd(lastEnd: Map<number, string>, entry: PlannedTour, tour: ImportedTour): void {
  const endsOn = tour.draft.record.tour.ends_on;
  if (!endsOn) return;
  lastEnd.set(entry.holderId, endsOn);
  lastEnd.set(entry.challengerId, endsOn);
}

export interface RunResult {
  imported: { planned: PlannedTour; tour: ImportedTour }[];
  failed: { planned: PlannedTour; reason: string }[];
}

/**
 * Saves the planned tours in order. With `expected` digests (an apply after review) a tour
 * missing from the review or generating differently stops the run.
 */
export async function runImport(
  selected: sqlite3.Database,
  planned: readonly PlannedTour[],
  expected: ReadonlyMap<string, string> | null,
  onProgress: (line: string) => void = () => undefined,
): Promise<RunResult> {
  const result: RunResult = { imported: [], failed: [] };
  const lastEnd = new Map<number, string>();
  for (const entry of planned) {
    const key = sourceKey(entry.source);
    if (expected && !expected.has(key)) {
      result.failed.push({ planned: entry, reason: 'Not in the reviewed plan' });
      break;
    }
    try {
      const notBefore = latestEnd(lastEnd, entry);
      const tour = await importPlannedTour(selected, entry, {
        apply: true,
        expected: expected?.get(key),
        notBefore,
      });
      recordEnd(lastEnd, entry, tour);
      result.imported.push({ planned: entry, tour });
      onProgress(`. ${key}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result.failed.push({ planned: entry, reason });
      onProgress(`x ${key}: ${reason}`);
      if (expected) break;
    }
  }
  return result;
}
