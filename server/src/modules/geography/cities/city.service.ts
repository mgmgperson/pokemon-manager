import sqlite3 from 'sqlite3';
import { WITHOUT_FOREIGN_KEYS, withSaveConnection } from '../../../infrastructure/database/save-connection';
import {
  createGymLeader,
  createCity,
  createStadium,
  cityRegionExists,
  deleteGymLeadersForCity,
  deleteStadium,
  findCityRecord,
  findStadiumsForCity,
  stadiumIsReferenced,
  updateCity,
  updateStadium,
  type CityWriteInput,
  type City,
  type GymLeaderWriteInput,
  type StadiumWriteInput,
} from './city.repository';
import { CityLocationError, requirePositiveInteger, parseGeographyId, validateCityLocation } from './city-location.service';
import { RequestError } from '../../../infrastructure/http/request-error';

interface StadiumEditInput extends StadiumWriteInput {
  id?: number;
}

export interface CityUpdateInput extends CityWriteInput {
  stadiums?: StadiumEditInput[];
  removed_stadium_ids?: number[];
  gymLeaders?: GymLeaderWriteInput[];
}

export class CityUpdateError extends RequestError {
  readonly leader: GymLeaderWriteInput;

  constructor(leader: GymLeaderWriteInput) {
    super(400, `Invalid trainer_id: ${leader.trainer_id} is not a number`);
    this.leader = leader;
  }
}

function validateCityFields(city: CityWriteInput): void {
  if (!city || typeof city !== 'object' || Array.isArray(city)) {
    throw new CityLocationError(400, 'City body must be an object');
  }
  if (city.name !== undefined && (typeof city.name !== 'string' || !city.name.trim())) {
    throw new CityLocationError(400, 'City name must be a non-empty string');
  }
  if (city.region_id !== undefined) requirePositiveInteger(city.region_id, 'region_id');
  if (city.location_id !== undefined && city.location_id !== null) requirePositiveInteger(city.location_id, 'location_id');
  if (city.population !== undefined && city.population !== null) requirePositiveInteger(city.population, 'population');
  if (city.description !== undefined && city.description !== null && typeof city.description !== 'string') {
    throw new CityLocationError(400, 'description must be a string or null');
  }
  for (const key of ['x_coordinate', 'y_coordinate'] as const) {
    const value = city[key];
    if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new CityLocationError(400, `${key} must be between 0 and 1, or null`);
    }
  }
}

export function createCityDetails(database: sqlite3.Database, input: CityWriteInput): Promise<City> {
  validateCityFields(input);
  if (!input.name || input.region_id === undefined) throw new CityLocationError(400, 'Name and region_id are required');
  const city: Required<CityWriteInput> = {
    name: input.name.trim(), region_id: input.region_id, population: input.population ?? null,
    description: input.description ?? null, x_coordinate: input.x_coordinate ?? 0.5,
    y_coordinate: input.y_coordinate ?? 0.5, location_id: input.location_id ?? null,
  };
  return withSaveConnection(database, true, async (database) => {
    if (!await cityRegionExists(database, city.region_id)) throw new CityLocationError(404, 'Region not found');
    await validateCityLocation(database, city);
    const statement = await createCity(database, city);
    return { id: statement.lastInsertId, ...city };
  }, WITHOUT_FOREIGN_KEYS);
}

function validateStadiumEdits(stadiums: readonly StadiumEditInput[]): Set<number> {
  const ids = new Set<number>();
  for (const stadium of stadiums) {
    if (stadium.id !== undefined) {
      requirePositiveInteger(stadium.id, 'stadium.id');
      if (ids.has(stadium.id)) throw new CityLocationError(400, 'Stadium IDs must not be repeated');
      ids.add(stadium.id);
    }
    for (const field of ['name', 'type'] as const) {
      if (stadium[field] !== undefined && stadium[field] !== null && typeof stadium[field] !== 'string') {
        throw new CityLocationError(400, `Stadium ${field} must be a string or null`);
      }
    }
    if (stadium.capacity !== undefined && stadium.capacity !== null
      && (!Number.isSafeInteger(stadium.capacity) || stadium.capacity < 0)) {
      throw new CityLocationError(400, 'Stadium capacity must be a nonnegative whole number or null');
    }
  }
  return ids;
}

async function saveCityStadiums(database: sqlite3.Database, cityId: string, stadiums: readonly StadiumEditInput[], removedIds: readonly number[]): Promise<void> {
  const ids = validateStadiumEdits(stadiums);
  const existing = await findStadiumsForCity(database, cityId);
  const byId = new Map(existing.map(stadium => [stadium.id, stadium]));
  const edits = stadiums.map(stadium => {
    if (stadium.id === undefined) return stadium;
    const current = byId.get(stadium.id);
    if (!current) throw new CityLocationError(400, `Stadium #${stadium.id} does not belong to this city`);
    return {
      id: stadium.id,
      name: stadium.name === undefined ? current.name : stadium.name,
      type: stadium.type === undefined ? current.type : stadium.type,
      capacity: stadium.capacity === undefined ? current.capacity : stadium.capacity,
    };
  });
  for (const removedId of removedIds) {
    requirePositiveInteger(removedId, 'removed_stadium_ids');
    if (ids.has(removedId) || !byId.has(removedId)) {
      throw new CityLocationError(400, 'Removed stadium IDs must belong to this city and must not also be updated');
    }
  }
  const removed = existing.filter(stadium => removedIds.includes(stadium.id));
  for (const stadium of removed) {
    if (await stadiumIsReferenced(database, stadium.id)) {
      const name = stadium.name ?? `stadium #${stadium.id}`;
      throw new CityLocationError(409, `Cannot remove ${name}: it is referenced by a tour, match or event. Keep it in the stadium list.`);
    }
  }
  for (const stadium of edits) {
    if (stadium.id === undefined) await createStadium(database, cityId, stadium);
    else await updateStadium(database, cityId, stadium.id, stadium);
  }
  for (const stadium of removed) await deleteStadium(database, cityId, stadium.id);
}

export function updateCityDetails(
  database: sqlite3.Database,
  cityId: string,
  city: CityUpdateInput
): Promise<void> {
  validateCityFields(city);
  if (city.removed_stadium_ids !== undefined && !Array.isArray(city.removed_stadium_ids)) {
    throw new CityLocationError(400, 'removed_stadium_ids must be an array');
  }
  for (const entries of [city.stadiums, city.gymLeaders]) {
    if (entries !== undefined && (!Array.isArray(entries)
      || entries.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry)))) {
      throw new CityLocationError(400, 'stadiums and gymLeaders must be arrays of objects');
    }
  }
  const id = parseGeographyId(cityId);
  return withSaveConnection(database, true, async (database) => {
    const current = await findCityRecord(database, id);
    if (!current) throw new CityLocationError(404, 'City not found');
    const updated: City = {
      id, name: city.name?.trim() ?? current.name, region_id: city.region_id ?? current.region_id,
      population: city.population === undefined ? current.population : city.population,
      description: city.description === undefined ? current.description : city.description,
      x_coordinate: city.x_coordinate === undefined ? current.x_coordinate : city.x_coordinate,
      y_coordinate: city.y_coordinate === undefined ? current.y_coordinate : city.y_coordinate,
      location_id: city.location_id === undefined ? current.location_id : city.location_id,
    };
    if (!await cityRegionExists(database, updated.region_id)) throw new CityLocationError(404, 'Region not found');
    await validateCityLocation(database, updated, id);
    await updateCity(database, cityId, updated);

    if (Array.isArray(city.stadiums) || city.removed_stadium_ids !== undefined) {
      await saveCityStadiums(database, cityId, city.stadiums ?? [], city.removed_stadium_ids ?? []);
    }

    if (Array.isArray(city.gymLeaders)) {
      await deleteGymLeadersForCity(database, cityId);
      for (const leader of city.gymLeaders) {
        const trainerId = Number(leader.trainer_id);
        if (Number.isNaN(trainerId)) {
          throw new CityUpdateError(leader);
        }
        await createGymLeader(database, cityId, trainerId, leader);
      }
    }
  }, WITHOUT_FOREIGN_KEYS);
}
