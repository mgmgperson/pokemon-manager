import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import sqlite3 from 'sqlite3';
import { WITHOUT_FOREIGN_KEYS, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { allocateLocationPopulations, seededRandom } from '../../../generators/locationPopulationGenerator';
import { CityLocationError, requirePositiveInteger } from '../cities/city-location.service';
import { parseLocationPolygon, isMapPoint, type MapPoint } from '../cities/city-location-matching';
import { findLocationAuthoringState } from './location-authoring.repository';
import { createBasicLocation } from './location.repository';
import { isSimpleLocationPolygon, locationPolygonsOverlap } from './location-polygon-validation';

export interface LocationDraft {
  key: string;
  name: string;
  weight: number;
  polygon: MapPoint[];
  description: string;
  cityIds: number[];
  exactCityPopulation: boolean;
}
export interface LocationAuthoringRequest {
  regionId: number;
  snapshot: string;
  populationBudget: number;
  seed: string;
  variation: number;
  drafts: LocationDraft[];
}
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fail(message: string, status: number = 400): never { throw new CityLocationError(status, message); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Expected an object');
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, limit: number, empty: boolean = false): string {
  if (typeof value !== 'string' || value.trim().length > limit || (!empty && !value.trim())) fail(`Invalid ${label}`);
  return value.trim();
}

async function buildContext(database: sqlite3.Database, regionId: number) {
  const state = await findLocationAuthoringState(database, regionId);
  if (!state.region) fail('Region not found', 404);
  const region = state.region;
  if (region.population === null || !Number.isSafeInteger(region.population) || region.population <= 0) fail('Complete the regional population first', 409);
  if (state.locations.some(location => location.population === null || !Number.isSafeInteger(location.population) || location.population < 0)) {
    fail('Complete saved location populations before allocating new locations', 409);
  }
  const assignedPopulation = state.locations.reduce((sum, location) => sum + location.population!, 0);
  if (!Number.isSafeInteger(assignedPopulation) || assignedPopulation > region.population) fail('Saved locations exceed the regional population', 409);
  let mapVersion: string | null = null;
  try {
    mapVersion = createHash('sha256').update(await readFile(resolve(__dirname,
      '../../../../../frontend-v2/public/regions', `${region.name.toLowerCase()}.png`))).digest('hex');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return { region, saveKey: hash(state.databaseFile), snapshot: hash({ state, mapVersion }), mapVersion,
    assignedPopulation, remainingPopulation: region.population - assignedPopulation,
    locations: state.locations.map(location => ({ id: location.id, name: location.name, population: location.population,
      polygon: parseLocationPolygon(location.area_coordinates) })), cities: state.cities };
}
export type LocationAuthoringContext = Awaited<ReturnType<typeof buildContext>>;

function parseRequest(value: unknown): LocationAuthoringRequest {
  const input = record(value);
  if (!Array.isArray(input.drafts) || input.drafts.length < 1 || input.drafts.length > 200) fail('Review between 1 and 200 locations');
  if (typeof input.variation !== 'number' || !Number.isFinite(input.variation) || input.variation < 0 || input.variation >= 1) fail('Variation must be between 0 (inclusive) and 1 (exclusive)');
  const keys = new Set<string>();
  const drafts = input.drafts.map((value: unknown): LocationDraft => {
    const draft = record(value), key = text(draft.key, 'draft key', 80);
    if (keys.has(key)) fail('Repeated draft key');
    keys.add(key);
    if (typeof draft.weight !== 'number' || !Number.isFinite(draft.weight) || draft.weight <= 0) fail('Weights must be positive finite numbers');
    if (typeof draft.exactCityPopulation !== 'boolean') fail('Exact city population must be a boolean');
    if (!Array.isArray(draft.cityIds)) fail('City floors must be an array');
    if (!Array.isArray(draft.polygon) || draft.polygon.length < 3 || draft.polygon.length > 500) fail('Draw between 3 and 500 vertices per polygon');
    const polygon = draft.polygon.map((value: unknown): MapPoint => {
      const point = record(value);
      if (typeof point.x !== 'number' || typeof point.y !== 'number' || !isMapPoint({ x: point.x, y: point.y })) fail('Invalid normalized map point');
      return { x: point.x, y: point.y };
    });
    if (!isSimpleLocationPolygon(polygon)) fail('Polygons must have area and cannot cross or touch themselves');
    return { key, name: text(draft.name, 'location name', 200), weight: draft.weight, polygon,
      description: text(draft.description, 'description', 4000, true),
      cityIds: draft.cityIds.map(id => requirePositiveInteger(id, 'city id')), exactCityPopulation: draft.exactCityPopulation };
  });
  return { regionId: requirePositiveInteger(input.regionId, 'regionId'), snapshot: text(input.snapshot, 'snapshot', 64),
    populationBudget: requirePositiveInteger(input.populationBudget, 'populationBudget'), seed: text(input.seed, 'seed', 200), variation: input.variation, drafts };
}

async function buildPreview(database: sqlite3.Database, value: unknown) {
  const request = parseRequest(value), context = await buildContext(database, request.regionId);
  if (context.snapshot !== request.snapshot) fail('Geography, map or selected save changed. Refresh the context and preview again.', 409);
  if (!context.mapVersion) fail('A region map is required before authoring locations', 409);
  if (request.populationBudget > context.remainingPopulation) fail('Batch budget exceeds the remaining regional population', 409);
  const usedNames = new Set(context.locations.map(location => location.name.normalize('NFKC').toLowerCase().trim()));
  const usedCities = new Set<number>(), polygons = context.locations.filter(location => location.polygon !== null)
    .map(location => ({ name: location.name, polygon: location.polygon! }));
  const estimates = request.drafts.map(draft => {
    const normalized = draft.name.normalize('NFKC').toLowerCase();
    if (usedNames.has(normalized)) fail(`Repeated location name: ${draft.name}`);
    usedNames.add(normalized);
    for (const other of polygons) if (locationPolygonsOverlap(draft.polygon, other.polygon)) fail(`${draft.name} overlaps ${other.name}`);
    polygons.push({ name: draft.name, polygon: draft.polygon });
    let cityFloor = 0;
    for (const id of draft.cityIds) {
      if (usedCities.has(id)) fail('A city can establish a floor for only one draft');
      const city = context.cities.find(city => city.id === id);
      if (!city || city.location_id !== null) fail('City floors must use currently unlinked cities in this region');
      cityFloor += requirePositiveInteger(city.population, `Population of ${city.name}`);
      if (!Number.isSafeInteger(cityFloor)) fail('City floor exceeds the safe integer range');
      usedCities.add(id);
    }
    if (draft.exactCityPopulation && cityFloor === 0) fail('Select cities before using exact city population');
    return { name: draft.name, group: '', estimateMillions: draft.weight, minimumPopulation: Math.max(1, cityFloor),
      ...(draft.exactCityPopulation ? { fixedPopulation: cityFloor } : {}) };
  });
  let populations: number[];
  try { populations = allocateLocationPopulations(estimates, request.populationBudget, request.variation, seededRandom(request.seed)); }
  catch (error) { fail(error instanceof Error ? error.message : 'Unable to allocate location populations'); }
  const locations = request.drafts.map((draft, index) => ({ key: draft.key, name: draft.name, population: populations[index], minimumPopulation: estimates[index].minimumPopulation }));
  return { request, locations, reviewToken: hash({ request, locations }), remainingPopulation: context.remainingPopulation - request.populationBudget };
}
export type LocationAuthoringPreview = Awaited<ReturnType<typeof buildPreview>>;

export function getLocationAuthoringContext(database: sqlite3.Database, regionId: number): Promise<LocationAuthoringContext> {
  return withSaveConnection(database, false, (database) => buildContext(database, regionId), WITHOUT_FOREIGN_KEYS);
}
export function previewLocationDrafts(database: sqlite3.Database, input: unknown): Promise<LocationAuthoringPreview> {
  return withSaveConnection(database, false, (database) => buildPreview(database, input), WITHOUT_FOREIGN_KEYS);
}
export function applyLocationDrafts(database: sqlite3.Database, input: unknown): Promise<Array<{ id: number; name: string; population: number }>> {
  return withSaveConnection(database, true, async (database) => {
    const preview = await buildPreview(database, input);
    if (record(input).reviewToken !== preview.reviewToken) fail('Drafts changed since preview. Preview again before saving.', 409);
    const created = [];
    for (let index = 0; index < preview.locations.length; index++) {
      const draft = preview.request.drafts[index], location = preview.locations[index];
      const inserted = await createBasicLocation(database, { name: draft.name, region_id: preview.request.regionId,
        population: location.population, description: draft.description || null,
        area_coordinates: draft.polygon.map(point => [point.y, point.x]), parent_location_id: null, travel_time: null, accessibility: null });
      if (inserted.changes !== 1) fail('A location could not be created; the batch was rolled back', 409);
      created.push({ id: inserted.lastInsertId, name: draft.name, population: location.population });
    }
    return created;
  }, WITHOUT_FOREIGN_KEYS);
}
