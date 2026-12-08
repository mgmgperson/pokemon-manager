import { seededRandom } from '../locationPopulationGenerator';

export const MIN_STADIUM_CAPACITY = 25_000;
/** Ordinary new venues stay below this; the agent may raise real major-city venues. */
export const SUGGESTED_CAPACITY_CEILING = 60_000;
/** A city joins a nearby metro only when that metro's core is at least this many times larger. */
const SUBURB_POPULATION_RATIO = 2;
/** A suburb hosts a venue only at this share of its core's population, or at HOST_POPULATION_FLOOR. */
const HOST_POPULATION_SHARE = 0.25;
const HOST_POPULATION_FLOOR = 150_000;
/**
 * Venues grow with population^0.6, not linearly: real big metros hold 2–4 large stadiums (Madrid 2,
 * Paris 2, New York 4–5), because counts follow major clubs rather than residents. Applied both
 * between metros and between the cities of one metro, so big suburbs host some of a metro's venues.
 */
const CONCENTRATION_EXPONENT = 0.6;
/** Priority boost, up to +25%, for a metro with no venue that is far from every venue. Kept mild so
 * neighbouring towns still get venues (local derbies) instead of always losing to remote ones. */
const ISOLATION_WEIGHT = 0.25;
/** Distance, in suburb radii, at which the isolation boost reaches its maximum. */
const ISOLATION_RADII = 4;
const CAPACITY_JITTER = 4_000;

export interface PlacementCity {
  id: number;
  name: string;
  population: number;
  x: number;
  y: number;
  /** Existing stadiums of 25k or more in this city. */
  stadiums: number;
  /** Core city id named by the city's suburb location ("Greater Saffron"), when there is one. */
  metroOf?: number;
}

export interface Metro {
  core: PlacementCity;
  members: PlacementCity[];
  population: number;
  stadiums: number;
  /** Map distance from the core to the nearest city that already has a stadium. */
  nearestVenue: number;
}

export interface StadiumCandidate {
  order: number;
  /** Beyond the region target: a swap option for the reviewing agent, not a proposal. */
  reserve: boolean;
  city: PlacementCity;
  metroCore: string;
  metroPopulation: number;
  /** Stadiums the metro already had, including earlier candidates in this list. */
  metroStadiumsBefore: number;
  nearestVenue: number;
  suggestedCapacity: number;
}

export interface PlacementSettings {
  /** Stadiums to add to the region. */
  additions: number;
  reserve: number;
  /** Map units (region maps use 0–1 coordinates). */
  suburbRadius: number;
  seed: string;
}

const distance = (a: PlacementCity, b: PlacementCity): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The core city named by an authored suburb location, e.g. "Greater Saffron" or "Celadon Outskirts". */
export function suburbCoreName(locationName: string): string | undefined {
  const match = /^Greater (.+)$/.exec(locationName) ?? /^(.+) (?:Outskirts|Suburbs)$/.exec(locationName);
  return match?.[1];
}

/**
 * Largest first. A city in an authored suburb location joins its core's metro; any other city joins
 * the nearest much larger core within the radius, or starts its own metro.
 */
export function buildMetros(cities: readonly PlacementCity[], suburbRadius: number): Metro[] {
  const metros: Metro[] = [];
  const metroByCity = new Map<number, Metro>();
  for (const city of [...cities].sort((a, b) => b.population - a.population || a.id - b.id)) {
    const named = city.metroOf === undefined ? undefined : metroByCity.get(city.metroOf);
    const host = named ?? nearestCore(metros, city, suburbRadius);
    if (host) {
      host.members.push(city);
      host.population += city.population;
      host.stadiums += city.stadiums;
      metroByCity.set(city.id, host);
    } else {
      const metro = { core: city, members: [city], population: city.population, stadiums: city.stadiums, nearestVenue: 0 };
      metros.push(metro);
      metroByCity.set(city.id, metro);
    }
  }
  const venues = cities.filter((city) => city.stadiums > 0);
  for (const metro of metros) {
    metro.nearestVenue = venues.length === 0
      ? Number.POSITIVE_INFINITY
      : Math.min(...venues.map((venue) => distance(metro.core, venue)));
  }
  return metros;
}

function nearestCore(metros: readonly Metro[], city: PlacementCity, radius: number): Metro | undefined {
  let best: Metro | undefined;
  let bestDistance = radius;
  for (const metro of metros) {
    const gap = distance(metro.core, city);
    if (gap <= bestDistance && metro.core.population >= SUBURB_POPULATION_RATIO * city.population) {
      best = metro;
      bestDistance = gap;
    }
  }
  return best;
}

/** Sainte-Laguë quotient on a concentration-damped population. */
const quotient = (population: number, seats: number): number =>
  population ** CONCENTRATION_EXPONENT / (2 * seats + 1);

/** Metro priority, with an isolation boost while the metro has no venue. */
function priority(metro: Metro, seats: number, suburbRadius: number): number {
  const isolation = seats === 0 ? Math.min(1, metro.nearestVenue / (ISOLATION_RADII * suburbRadius)) : 0;
  return quotient(metro.population, seats) * (1 + ISOLATION_WEIGHT * isolation);
}

function pickHost(metro: Metro, added: ReadonlyMap<number, number>): PlacementCity {
  const minimum = Math.min(HOST_POPULATION_SHARE * metro.core.population, HOST_POPULATION_FLOOR);
  const hosts = metro.members.filter((city) => city === metro.core || city.population >= minimum);
  const share = (city: PlacementCity): number => quotient(city.population, city.stadiums + (added.get(city.id) ?? 0));
  return hosts.reduce((best, city) => (share(city) > share(best) ? city : best), metro.core);
}

/**
 * Sized by the residents each venue serves (metro population / venues including this one), so a
 * metro's later venues are smaller. 250k people → 25k seats, 25M → the ceiling, on a log scale;
 * calibrated so most new venues land at 25–40k, the real-world majority of 25k+ stadiums.
 */
export function suggestCapacity(catchment: number, random: () => number): number {
  const scale = Math.min(1, Math.max(0, Math.log10(catchment / 250_000) / 2));
  const base = MIN_STADIUM_CAPACITY + scale * (SUGGESTED_CAPACITY_CEILING - MIN_STADIUM_CAPACITY);
  const jittered = base + (random() * 2 - 1) * CAPACITY_JITTER;
  const rounded = Math.round(jittered / 1_000) * 1_000;
  return Math.min(SUGGESTED_CAPACITY_CEILING, Math.max(MIN_STADIUM_CAPACITY, rounded));
}

/** Ranks where new stadiums should go, most underserved metro first. */
export function placeStadiums(metros: readonly Metro[], settings: PlacementSettings): StadiumCandidate[] {
  const random = seededRandom(settings.seed);
  const seats = new Map(metros.map((metro) => [metro, metro.stadiums]));
  const added = new Map<number, number>();
  const candidates: StadiumCandidate[] = [];
  const total = settings.additions + settings.reserve;
  while (candidates.length < total && metros.length > 0) {
    const metro = metros.reduce((best, next) => {
      const nextPriority = priority(next, seats.get(next) ?? 0, settings.suburbRadius);
      return nextPriority > priority(best, seats.get(best) ?? 0, settings.suburbRadius) ? next : best;
    });
    const before = seats.get(metro) ?? 0;
    const city = pickHost(metro, added);
    seats.set(metro, before + 1);
    added.set(city.id, (added.get(city.id) ?? 0) + 1);
    candidates.push({
      order: candidates.length + 1,
      reserve: candidates.length >= settings.additions,
      city,
      metroCore: metro.core.name,
      metroPopulation: metro.population,
      metroStadiumsBefore: before,
      nearestVenue: metro.nearestVenue,
      suggestedCapacity: suggestCapacity(metro.population / (before + 1), random),
    });
  }
  return candidates;
}

export function regionTarget(regionPopulation: number, densityPerMillion: number): number {
  return Math.round((regionPopulation / 1_000_000) * densityPerMillion);
}
