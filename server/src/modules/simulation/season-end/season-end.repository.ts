import type sqlite3 from 'sqlite3';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';
import { addProgressColumns } from '../results/results.repository';

export interface HomeRegion {
  id: number;
  population: number;
  /** Active trainers from there. */
  trainers: number;
}

export interface HomeCity {
  id: number;
  region_id: number;
  population: number;
}

/** Adds the dates trainers joined and left to a save that has not reached a season's end yet. */
export const prepareComings = (database: sqlite3.Database): Promise<void> =>
  addProgressColumns(database, { joined_on: 'DATE', left_on: 'DATE' });

/** Everyone with a title or a gym. Nothing can fill an empty one yet, so they stay. */
export const findSeated = async (database: sqlite3.Database): Promise<Set<number>> => {
  const rows = await queryAll<{ id: number }>(
    database,
    `SELECT trainer_id AS id FROM champion UNION SELECT trainer_id FROM elite_four
    UNION SELECT trainer_id FROM grand_champion UNION SELECT trainer_id FROM gym_leader WHERE trainer_id IS NOT NULL`,
  );
  return new Set(rows.map(({ id }) => id));
};

/** Takes trainers off the active list. Their page and history stay; like everyone inactive, they have no PWTR. */
export async function retireTrainers(database: sqlite3.Database, trainerIds: readonly number[], date: string): Promise<void> {
  const ids = JSON.stringify(trainerIds);
  await runStatement(database, 'UPDATE trainer SET active_status = 0, pwtr_rating = NULL WHERE id IN (SELECT value FROM json_each(?))', [ids]);
  await saveDates(database, 'left_on', trainerIds, date);
}

export async function saveDates(
  database: sqlite3.Database,
  column: 'joined_on' | 'left_on',
  trainerIds: readonly number[],
  date: string,
): Promise<void> {
  await runStatement(
    database,
    `INSERT INTO trainer_progress(trainer_id, ${column}) SELECT value, ? FROM json_each(?) WHERE true
    ON CONFLICT(trainer_id) DO UPDATE SET ${column} = excluded.${column}`,
    [date, JSON.stringify(trainerIds)],
  );
}

export const findHomeRegions = (database: sqlite3.Database): Promise<HomeRegion[]> =>
  queryAll(
    database,
    `SELECT region.id, COALESCE(region.population, 0) AS population,
      (SELECT COUNT(*) FROM trainer WHERE trainer.region_id = region.id AND trainer.active_status = 1) AS trainers
    FROM region ORDER BY region.id`,
  );

export const findHomeCities = (database: sqlite3.Database): Promise<HomeCity[]> =>
  queryAll(database, 'SELECT id, region_id, population FROM city WHERE population > 0 ORDER BY id');

export const findNames = (database: sqlite3.Database): Promise<{ fname: string | null; lname: string | null }[]> =>
  queryAll(database, 'SELECT fname, lname FROM trainer');

/** Every active PWTR, best first. */
export const findActivePwtrs = async (database: sqlite3.Database): Promise<number[]> => {
  const rows = await queryAll<{ rating: number }>(
    database,
    'SELECT pwtr_rating AS rating FROM trainer WHERE active_status = 1 AND pwtr_rating IS NOT NULL ORDER BY pwtr_rating DESC',
  );
  return rows.map(({ rating }) => rating);
};
