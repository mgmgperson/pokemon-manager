import { createHash } from 'crypto';
import type sqlite3 from 'sqlite3';
import { queryAll, queryOne } from '../../infrastructure/database/sqlite';

export interface RegionRow {
  id: number;
  name: string;
  population: number | null;
}

export interface RegionStadiumRow {
  id: number;
  city_id: number;
  city: string;
  name: string | null;
  capacity: number | null;
}

export async function findRegion(database: sqlite3.Database, name: string): Promise<RegionRow> {
  const region = await queryOne<RegionRow>(
    database,
    'SELECT id, name, population FROM region WHERE lower(name) = lower(?)',
    [name],
  );
  if (!region) throw new Error(`Region not found: ${name}`);
  return region;
}

export function findRegionStadiums(database: sqlite3.Database, regionId: number): Promise<RegionStadiumRow[]> {
  return queryAll<RegionStadiumRow>(
    database,
    `SELECT s.id, s.city_id, c.name AS city, s.name, s.capacity
       FROM stadium s JOIN city c ON c.id = s.city_id
      WHERE c.region_id = ? ORDER BY s.id`,
    [regionId],
  );
}

/** Fingerprint of a region's stadiums; apply refuses a draft made against a different set. */
export function stadiumSnapshot(stadiums: readonly RegionStadiumRow[]): string {
  const rows = stadiums.map((stadium) => [stadium.id, stadium.city_id, stadium.name, stadium.capacity]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Normalized form used to keep stadium names unique across the world. */
export const nameKey = (name: string): string => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
