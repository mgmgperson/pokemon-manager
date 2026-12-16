import sqlite3 from 'sqlite3';
import { WITHOUT_FOREIGN_KEYS, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { parseGeographyId, validateLocationCityBudget } from '../cities/city-location.service';
import {
  deleteLocationTerrain,
  deleteLocationTerrains,
  createLocationTerrain,
  replaceLocationTerrainRate,
  updateLocation,
  type LocationTerrainWriteInput,
  type LocationWriteInput,
} from './location.repository';
import { RequestError } from '../../../infrastructure/http/request-error';

export interface LocationUpdateInput extends LocationWriteInput {
  terrains?: LocationTerrainWriteInput[];
}

export interface TerrainRateUpdate {
  location_id?: number;
  terrain_id?: number;
  rate?: number | null;
}

export function updateLocationDetails(
  database: sqlite3.Database,
  locationId: string,
  location: LocationUpdateInput
): Promise<void> {
  return withSaveConnection(database, true, async (database) => {
    await validateLocationCityBudget(database, parseGeographyId(locationId), location);
    await updateLocation(database, locationId, location);
    if (Array.isArray(location.terrains)) {
      await deleteLocationTerrains(database, locationId);
      for (const terrain of location.terrains) {
        await createLocationTerrain(database, locationId, terrain);
      }
    }
  }, WITHOUT_FOREIGN_KEYS);
}

export function updateTerrainRates(
  database: sqlite3.Database,
  updates: TerrainRateUpdate[]
): Promise<void> {
  return withSaveConnection(database, true, async (database) => {
    for (const update of updates) {
      if (update.location_id === undefined || update.terrain_id === undefined) {
        throw new RequestError(400, 'location_id and terrain_id are required');
      }
      if (update.rate === null || update.rate === 0) {
        await deleteLocationTerrain(database, update.location_id, update.terrain_id);
      } else {
        await replaceLocationTerrainRate(database, update.location_id, update.terrain_id, update.rate);
      }
    }
  }, WITHOUT_FOREIGN_KEYS);
}
