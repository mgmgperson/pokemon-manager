import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryOne } from '../../../infrastructure/database/sqlite';
import { WITHOUT_FOREIGN_KEYS, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { createStadium, findCityRecord, cityRegionExists } from '../cities/city.repository';
import { findStadiumCities, type StadiumCityPage, type Stadium } from './stadium.repository';

const identifier = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const pathId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(identifier);
const querySchema = z.strictObject({
  page: pathId.default(1),
  pageSize: pathId.pipe(z.number().max(100)).default(25),
  search: z.string().trim().max(200).default(''),
  availability: z.enum(['all', 'with', 'without']).default('all'),
  sort: z.enum(['population', 'name']).default('population'),
  direction: z.enum(['asc', 'desc']).default('desc'),
  cityId: pathId.optional(),
}).refine(input => Number.isSafeInteger((input.page - 1) * input.pageSize), { error: 'Pagination offset is too large' });
const createSchema = z.strictObject({
  region_id: identifier,
  name: z.string().trim().min(1).max(200),
  type: z.string().trim().max(100).nullable().default(null),
  capacity: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
});

export class StadiumError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function listStadiumCities(database: sqlite3.Database, region: unknown, query: unknown): Promise<StadiumCityPage> {
  const regionId = pathId.parse(region);
  const input = querySchema.parse(query);
  if (!await cityRegionExists(database, regionId)) throw new StadiumError(404, 'Region not found');
  return findStadiumCities(database, { ...input, regionId });
}

export async function addCityStadium(database: sqlite3.Database, city: unknown, body: unknown): Promise<Stadium & { region_id: number }> {
  const cityId = pathId.parse(city);
  const input = createSchema.parse(body);
  return withSaveConnection(database, true, async (database) => {
    const existing = await findCityRecord(database, cityId);
    if (!existing) throw new StadiumError(404, 'City not found');
    if (existing.region_id !== input.region_id) throw new StadiumError(400, 'The selected city does not belong to this region');
    const statement = await createStadium(database, String(cityId), input);
    const stadium = await queryOne<Stadium>(database, 'SELECT id,city_id,name,type,capacity FROM stadium WHERE id=?', [statement.lastInsertId]);
    if (!stadium) throw new StadiumError(500, 'Created stadium could not be read');
    return { ...stadium, region_id: existing.region_id };
  }, WITHOUT_FOREIGN_KEYS);
}
