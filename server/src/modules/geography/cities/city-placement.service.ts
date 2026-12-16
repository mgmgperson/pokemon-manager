import { createHash } from 'crypto';
import sqlite3 from 'sqlite3';
import { WITHOUT_FOREIGN_KEYS, withSaveConnection } from '../../../infrastructure/database/save-connection';
import type { RegionSummary } from '../regions/region.repository';
import type { City } from './city.repository';
import { isMapPoint, type MapPoint } from './city-location-matching';
import { CityLocationError, requirePositiveInteger } from './city-location.service';
import { findCityPlacementState, updateCityPoint } from './city-placement.repository';

export interface CityPlacementReview {
  snapshot: string;
  region: RegionSummary;
  cities: City[];
}

function object(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new CityLocationError(400, `Invalid ${label}`);
  }
  return value as Record<string, unknown>;
}

async function buildReview(database: sqlite3.Database, regionId: number): Promise<CityPlacementReview> {
  requirePositiveInteger(regionId, 'regionId');
  const state = await findCityPlacementState(database, regionId);
  if (!state.region) throw new CityLocationError(404, 'Region not found');
  return { snapshot: createHash('sha256').update(JSON.stringify(state)).digest('hex'), region: state.region, cities: state.cities };
}

export function getCityPlacements(database: sqlite3.Database, regionId: number): Promise<CityPlacementReview> {
  return withSaveConnection(database, false, (database) => buildReview(database, regionId), WITHOUT_FOREIGN_KEYS);
}

export function saveCityPlacements(database: sqlite3.Database, regionId: number, body: unknown): Promise<CityPlacementReview> {
  const input = object(body, ['snapshot', 'moves'], 'placement request');
  if (typeof input.snapshot !== 'string' || !/^[a-f0-9]{64}$/.test(input.snapshot)) {
    throw new CityLocationError(400, 'A valid placement snapshot is required');
  }
  if (!Array.isArray(input.moves) || input.moves.length === 0) throw new CityLocationError(400, 'Choose at least one city to move');
  const moves = input.moves.map((value: unknown) => {
    const move = object(value, ['cityId', 'point'], 'city move');
    const cityId = requirePositiveInteger(move.cityId, 'cityId');
    const point = object(move.point, ['x', 'y'], 'city point');
    if (typeof point.x !== 'number' || typeof point.y !== 'number' || !isMapPoint({ x: point.x, y: point.y })) {
      throw new CityLocationError(400, 'City coordinates must be finite numbers between 0 and 1');
    }
    return { cityId, point: { x: point.x, y: point.y } };
  });
  if (new Set(moves.map((move) => move.cityId)).size !== moves.length) throw new CityLocationError(400, 'Duplicate city moves are not allowed');
  return withSaveConnection(database, true, async (database) => {
    const review = await buildReview(database, regionId);
    if (input.snapshot !== review.snapshot) throw new CityLocationError(409, 'Save or city data changed. Refresh and review the positions before saving.');
    if (moves.length > review.cities.length) throw new CityLocationError(400, 'Too many city moves for this region');
    const cities = new Map(review.cities.map((city) => [city.id, city]));
    let changed = false;
    for (const move of moves) {
      const city = cities.get(move.cityId);
      if (!city) throw new CityLocationError(400, 'Every city must belong to the selected region');
      changed ||= city.x_coordinate !== move.point.x || city.y_coordinate !== move.point.y;
    }
    if (!changed) throw new CityLocationError(400, 'No city positions have changed');
    for (const move of moves) {
      const statement = await updateCityPoint(database, regionId, move.cityId, move.point);
      if (statement.changes !== 1) throw new CityLocationError(409, 'A city changed; no positions were saved');
    }
    return buildReview(database, regionId);
  }, WITHOUT_FOREIGN_KEYS);
}
