import sqlite3 from 'sqlite3';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { type RegionSummary } from '../regions/region.repository';
import { type City } from '../cities/city.repository';
import { type LocationWriteInput } from './location.repository';

export interface AuthoringState {
  databaseFile: string;
  region: RegionSummary | null;
  locations: Array<Required<LocationWriteInput> & { id: number }>;
  cities: City[];
}

export async function findLocationAuthoringState(database: sqlite3.Database, regionId: number): Promise<AuthoringState> {
  const databases = await queryAll<{ name: string; file: string }>(database, 'PRAGMA database_list');
  return {
    databaseFile: databases.find(row => row.name === 'main')?.file ?? '',
    region: await queryOne<RegionSummary>(database, 'SELECT id,name,population FROM region WHERE id=?', [regionId]),
    locations: await queryAll<AuthoringState['locations'][number]>(database, 'SELECT * FROM location WHERE region_id=? ORDER BY id', [regionId]),
    cities: await queryAll<City>(database, 'SELECT * FROM city WHERE region_id=? ORDER BY id', [regionId]),
  };
}
