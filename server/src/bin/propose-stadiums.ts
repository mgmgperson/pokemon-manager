import { mkdir, writeFile } from 'fs/promises';
import { dirname, resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll } from '../infrastructure/database/sqlite';
import { buildMetros, MIN_STADIUM_CAPACITY, placeStadiums, regionTarget, suburbCoreName, type PlacementCity } from '../generators/stadiums/stadiumPlacement';
import { findRegion, findRegionStadiums, stadiumSnapshot } from '../generators/stadiums/stadiumSaveQueries';

const USAGE = 'Usage: npx ts-node src/bin/propose-stadiums.ts --database <save> --region <name> --out <candidates.json> '
  + '[--density 0.75] [--suburb-radius 0.06] [--reserve 25] [--seed <text>]';

interface CityRow extends PlacementCity {
  location: string | null;
  location_description: string | null;
}

interface Options {
  databasePath: string;
  region: string;
  out: string;
  density: number;
  suburbRadius: number;
  reserve: number;
  seed: string | undefined;
}

function positiveNumber(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${label} must be a positive number`);
  return parsed;
}

function readOptions(): Options {
  const { values } = parseArgs({
    options: {
      database: { type: 'string' }, region: { type: 'string' }, out: { type: 'string' },
      density: { type: 'string', default: '0.75' }, 'suburb-radius': { type: 'string', default: '0.06' },
      reserve: { type: 'string', default: '25' }, seed: { type: 'string' },
    },
    strict: true,
  });
  if (!values.database || !values.region || !values.out) throw new Error('--database, --region and --out are required');
  const reserve = Number(values.reserve);
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw new Error('--reserve must be a whole number');
  return {
    databasePath: resolve(values.database), region: values.region, out: resolve(values.out),
    density: positiveNumber(values.density, '--density'),
    suburbRadius: positiveNumber(values['suburb-radius'], '--suburb-radius'),
    reserve, seed: values.seed,
  };
}

async function main(): Promise<void> {
  const options = readOptions();
  const database = await openDatabase(options.databasePath, sqlite3.OPEN_READONLY);
  try {
    const region = await findRegion(database, options.region);
    if (!region.population) throw new Error(`${region.name} has no saved regional population`);
    const stadiums = await findRegionStadiums(database, region.id);
    const cities = await queryAll<CityRow>(database, `
      SELECT c.id, c.name, c.population, c.x_coordinate AS x, c.y_coordinate AS y,
             (SELECT count(*) FROM stadium s WHERE s.city_id = c.id AND s.capacity >= ?) AS stadiums,
             l.name AS location, l.description AS location_description
        FROM city c LEFT JOIN location l ON l.id = c.location_id
       WHERE c.region_id = ? AND c.population > 0 AND c.x_coordinate IS NOT NULL AND c.y_coordinate IS NOT NULL`,
    [MIN_STADIUM_CAPACITY, region.id]);
    const competitions = await queryAll<{ name: string; description: string | null }>(database,
      'SELECT name, description FROM tournament_template WHERE region_id = ? ORDER BY name', [region.id]);

    const target = regionTarget(region.population, options.density);
    const existing = stadiums.filter((stadium) => (stadium.capacity ?? 0) >= MIN_STADIUM_CAPACITY).length;
    const additions = Math.max(0, target - existing);
    const seed = options.seed ?? `${region.name}-stadiums`;
    const coreIds = new Map(cities.map((city) => [city.name.toLowerCase(), city.id]));
    const placed = cities.map((city) => {
      const core = city.location === null ? undefined : suburbCoreName(city.location);
      const metroOf = core === undefined ? undefined : coreIds.get(core.toLowerCase());
      return metroOf === undefined || metroOf === city.id ? city : { ...city, metroOf };
    });
    const metros = buildMetros(placed, options.suburbRadius);
    const candidates = placeStadiums(metros, { additions, reserve: options.reserve, suburbRadius: options.suburbRadius, seed });
    const details = new Map(cities.map((city) => [city.id, city]));

    const proposal = {
      generatedAt: new Date().toISOString(),
      databasePath: options.databasePath,
      region: { id: region.id, name: region.name, population: region.population },
      settings: { density: options.density, suburbRadius: options.suburbRadius, reserve: options.reserve, seed },
      target, existing, additions,
      stadiumSnapshot: stadiumSnapshot(stadiums),
      existingStadiums: stadiums.map(({ name, capacity, city }) => ({ name, capacity, city })),
      multiVenueCities: [...cities].filter((city) => city.stadiums > 1)
        .map((city) => ({ city: city.name, stadiums: city.stadiums })),
      competitions,
      candidates: candidates.map((candidate) => {
        const city = details.get(candidate.city.id);
        return {
          order: candidate.order, reserve: candidate.reserve,
          cityId: candidate.city.id, city: candidate.city.name, population: candidate.city.population,
          location: city?.location ?? null, locationDescription: city?.location_description ?? null,
          metroCore: candidate.metroCore, metroPopulation: candidate.metroPopulation,
          metroStadiumsBefore: candidate.metroStadiumsBefore,
          nearestVenue: Number.isFinite(candidate.nearestVenue) ? Number(candidate.nearestVenue.toFixed(3)) : null,
          suggestedCapacity: candidate.suggestedCapacity,
        };
      }),
    };
    await mkdir(dirname(options.out), { recursive: true });
    await writeFile(options.out, `${JSON.stringify(proposal, null, 2)}\n`, { flag: 'w' });
    process.stdout.write(`${JSON.stringify({ out: options.out, region: region.name, target, existing,
      additions, metros: metros.length, candidates: candidates.length }, null, 2)}\n`);
  } finally {
    await closeDatabase(database);
  }
}

if (require.main === module) main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`);
  process.exitCode = 1;
});
