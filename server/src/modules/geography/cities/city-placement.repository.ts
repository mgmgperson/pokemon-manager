import sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement, type StatementResult } from '../../../infrastructure/database/sqlite';
import type { RegionSummary } from '../regions/region.repository';
import type { City } from './city.repository';
import type { MapPoint } from './city-location-matching';

export async function findCityPlacementState(database: sqlite3.Database, regionId: number): Promise<{
  databaseFile: string; region: RegionSummary | null; cities: City[];
}> {
  const databases = await queryAll<{ name: string; file: string }>(database, 'PRAGMA database_list');
  const region = await queryOne<RegionSummary>(database, 'SELECT id, name, population FROM region WHERE id = ?', [regionId]);
  const cities = await queryAll<City>(database, 'SELECT * FROM city WHERE region_id = ? ORDER BY id', [regionId]);
  return { databaseFile: databases.find((entry) => entry.name === 'main')?.file ?? '', region, cities };
}

export function updateCityPoint(database: sqlite3.Database, regionId: number, cityId: number, point: MapPoint): Promise<StatementResult> {
  return runStatement(database, 'UPDATE city SET x_coordinate = ?, y_coordinate = ? WHERE id = ? AND region_id = ?',
    [point.x, point.y, cityId, regionId]);
}
