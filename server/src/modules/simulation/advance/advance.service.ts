import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { ensureDailyBackup } from '../../../infrastructure/database/dailyBackup';
import { saveFilePath, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { queryOne } from '../../../infrastructure/database/sqlite';
import { RequestError } from '../../../infrastructure/http/request-error';
import { addTourDays } from '../../../generators/tours/tourResults';
import { isClone } from '../../save-management/saves/save.service';
import { findActiveTrainerId, isActive } from '../../gameplay/game-state/game-state.repository';
import { seasonOf } from '../championships/championship-calendar';
import { findOwnMatch } from '../calendar/calendar.repository';
import { describeMatch } from '../calendar/calendar.service';
import { findWorldClock } from '../day/day.repository';
import { playDay, type PlayedDay } from '../day/day.service';
import { playAlone } from './skip';
import { readWorldBefore, sendSummary, type OwnWeekly } from './summary';

const STOPS = ['next', 'day', 'week', 'month', 'championship', 'season'] as const;

const advanceInput = z.strictObject({
  /** The date the player sees, so a second click or an old page plays nothing. */
  from: z.iso.date(),
  /** `next` stops before the played trainer's own match too; the others play it on the way. */
  to: z.enum(STOPS),
});

export interface AdvanceResult {
  /** The save's new date: the morning of the first day not played yet. */
  date: string;
  matches: number;
  /** The played trainer's match it stopped for, or null. */
  match_today: string | null;
  /** The summary in the inbox, or null when nothing happened. */
  message_id: number | null;
}

/** Whether to stop on a morning. Every stop ends with the season, because the world changes then. */
async function isStop(database: sqlite3.Database, { from, to }: z.output<typeof advanceInput>, date: string, trainerId: number): Promise<boolean> {
  const seasonStarts = date === seasonOf(date).from;
  switch (to) {
    case 'day':
      return true;
    case 'week':
      return seasonStarts || date >= addTourDays(from, 7);
    case 'month':
      return date.endsWith('-01');
    case 'season':
      return seasonStarts;
    case 'championship':
      return seasonStarts || (await queryOne(database, 'SELECT 1 FROM tournament_event WHERE start_date = ?', [date])) !== null;
    case 'next':
      return date.endsWith('-01') || (await findOwnMatch(database, trainerId, date)) !== null;
  }
}

const ownWeekly = (weekly: PlayedDay['weekly'], trainerId: number, date: string): OwnWeekly[] =>
  weekly.filter(({ winnerId, loserId }) => winnerId === trainerId || loserId === trainerId).map((result) => ({ ...result, date }));

async function playUntilStop(
  selected: sqlite3.Database,
  request: z.output<typeof advanceInput>,
  isStopping: () => boolean,
): Promise<AdvanceResult> {
  const { from } = request;
  const clock = await findWorldClock(selected);
  const trainerId = await findActiveTrainerId(selected);
  const file = await saveFilePath(selected);
  if (!clock || trainerId === null || !file) throw new RequestError(404, 'This save has no date to play from');
  if (clock.date !== from) throw new RequestError(409, `The save is already at ${clock.date}. Nothing was played.`);
  if (!(await isActive(selected, trainerId)))
    throw new RequestError(409, 'The trainer you played as has retired. Choose Play as on another trainer’s page to go on.');
  // Only before a save's very first day: after that it is a playthrough. A clone still has its original.
  if (clock.dice_seed === null && !isClone(file)) await ensureDailyBackup(selected, file, 'before-playing', []);

  const before = await readWorldBefore(selected, trainerId);
  let date = from;
  let matches = 0;
  const weekly: OwnWeekly[] = [];
  let failure: Error | null = null;
  try {
    do {
      const played = await playDay(selected, date);
      weekly.push(...ownWeekly(played.weekly, trainerId, date));
      date = played.date;
      matches += played.matches;
    } while (!isStopping() && !(await isStop(selected, request, date, trainerId)));
  } catch (error) {
    if (date === from) throw error;
    failure = error instanceof Error ? error : new Error(String(error));
  }
  const messageId = await withSaveConnection(selected, true, (database) => sendSummary(database, trainerId, { from, to: date }, { ...before, weekly }));
  if (failure !== null) throw failure;
  const match = await findOwnMatch(selected, trainerId, date);
  return { date, matches, match_today: match && describeMatch(match), message_id: messageId };
}

/** Plays days until the chosen stop and leaves a summary in the inbox. A day that fails keeps the ones before it. */
export async function advance(selected: sqlite3.Database, input: unknown): Promise<AdvanceResult> {
  const request = advanceInput.parse(input);
  return playAlone(selected, (isStopping) => playUntilStop(selected, request, isStopping));
}
