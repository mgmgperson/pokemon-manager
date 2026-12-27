import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { createVerifiedBackup } from '../../../infrastructure/database/verifiedBackup';
import { findWorldClock } from '../day/day.repository';
import { playDay } from '../day/day.service';
import { findBrokenRules } from './trial-checks';
import { writeReport } from './trial-report';

export interface TrialRequest {
  /** The save to copy. It is only read. */
  source: string;
  /** Where the copy goes; nothing may be there yet. */
  copy: string;
  /** The date the copy should reach, with nothing on it played yet. */
  until: string;
  onDay?: (date: string) => void;
}

const fingerprint = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

async function playCopy(original: sqlite3.Database, trial: sqlite3.Database, dates: { from: string; until: string }, onDay?: (date: string) => void): Promise<string> {
  const { from, until } = dates;
  let to = from;
  let matches = 0;
  let failure: string | null = null;
  while (to < until && failure === null) {
    try {
      const day = await playDay(trial);
      to = day.date;
      matches += day.matches;
      onDay?.(to);
    } catch (error) {
      // A failed day leaves the copy as it was the evening before, which is worth looking at.
      failure = error instanceof Error ? error.message : String(error);
    }
  }
  const problems = await findBrokenRules(original, trial, { from, now: to });
  return writeReport(original, trial, { from, to, matches, problems, failure });
}

/** Copies a save, plays the copy to a date and returns a one-page report. The copy stays; the save is untouched. */
export async function runTrial(request: TrialRequest): Promise<string> {
  const before = await fingerprint(request.source);
  const original = await openDatabase(request.source, sqlite3.OPEN_READONLY);
  try {
    const from = (await findWorldClock(original))?.date;
    if (!from) throw new Error('This save has no date to play from');
    if (request.until <= from) throw new Error(`The save is already at ${from}, so it cannot play to ${request.until}`);
    await createVerifiedBackup(original, request.copy);
    const trial = await openDatabase(request.copy);
    try {
      const report = await playCopy(original, trial, { from, until: request.until }, request.onDay);
      const same = (await fingerprint(request.source)) === before;
      return `${report}\n${same ? 'The original save is byte for byte the same.' : '**The original save changed while this ran.** Was it open in the app?'}\n`;
    } finally {
      await closeDatabase(trial);
    }
  } finally {
    await closeDatabase(original);
  }
}
