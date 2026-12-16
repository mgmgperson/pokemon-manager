import type sqlite3 from 'sqlite3';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';

export interface Stadium {
  id: number;
  city_id: number;
  name: string | null;
  type: string | null;
  capacity: number | null;
}

interface StadiumCity {
  id: number;
  name: string | null;
  population: number | null;
}

export interface StadiumCityQuery {
  regionId: number;
  page: number;
  pageSize: number;
  search: string;
  availability: 'all' | 'with' | 'without';
  sort: 'population' | 'name';
  direction: 'asc' | 'desc';
  cityId?: number;
}

export interface StadiumCityPage {
  cities: (StadiumCity & { stadiums: Stadium[] })[];
  total: number;
}

export async function findStadiumCities(database: sqlite3.Database, input: StadiumCityQuery): Promise<StadiumCityPage> {
  const filters = ['c.region_id = ?'];
  const parameters: (string | number)[] = [input.regionId];
  if (input.cityId !== undefined) {
    filters.push('c.id = ?');
    parameters.push(input.cityId);
  }
  if (input.search) {
    const search = `%${input.search.replace(/[\\%_]/g, '\\$&')}%`;
    filters.push("(c.name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM stadium s WHERE s.city_id=c.id AND s.name LIKE ? ESCAPE '\\'))");
    parameters.push(search, search);
  }
  if (input.availability !== 'all') {
    const condition = input.availability === 'with' ? 'EXISTS' : 'NOT EXISTS';
    filters.push(`${condition} (SELECT 1 FROM stadium s WHERE s.city_id=c.id)`);
  }
  const where = filters.join(' AND ');
  const total = await queryOne<{ total: number }>(database, `SELECT COUNT(*) AS total FROM city c WHERE ${where}`, parameters);
  const column = input.sort === 'name' ? 'c.name COLLATE NOCASE' : 'c.population';
  const direction = input.direction === 'asc' ? 'ASC' : 'DESC';
  const cities = await queryAll<StadiumCity>(database,
    `SELECT c.id,c.name,c.population FROM city c WHERE ${where}
     ORDER BY ${column} IS NULL, ${column} ${direction}, c.id LIMIT ? OFFSET ?`,
    [...parameters, input.pageSize, (input.page - 1) * input.pageSize]);
  if (!cities.length) return { cities: [], total: total?.total ?? 0 };
  const venues = await queryAll<Stadium>(database,
    `SELECT id,city_id,name,type,capacity FROM stadium WHERE city_id IN (${cities.map(() => '?').join(',')}) ORDER BY name,id`,
    cities.map(city => city.id));
  const byCity = new Map<number, Stadium[]>();
  for (const venue of venues) {
    const entries = byCity.get(venue.city_id) ?? [];
    entries.push(venue);
    byCity.set(venue.city_id, entries);
  }
  return { cities: cities.map(city => ({ ...city, stadiums: byCity.get(city.id) ?? [] })), total: total?.total ?? 0 };
}
