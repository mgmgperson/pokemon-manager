import type sqlite3 from 'sqlite3';
import { playDay } from '../modules/simulation/day/day.service';

/** Plays days one after another on a test save. */
export async function playDays(save: sqlite3.Database, days: number): Promise<void> {
  for (let day = 0; day < days; day += 1) await playDay(save);
}
