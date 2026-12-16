import type {
  TourPathProposal,
  TourVenue,
  TourVenueCity,
} from '../../modules/competitions/tours/tour.types';
import type {
  TourPathLock,
  TourPathInput,
  TourStopDraft,
  TourVenueProposal,
} from '../../modules/competitions/tours/tour.validation';
import { pickWeighted } from './tourRandom';

export const MIN_TOUR_VENUE_CITY_POPULATION = 500000;
export const TOUR_VENUE_CAPACITY = { min: 30000, max: 60000 };
const STOPS = 15;
const MAJOR_CITY_COUNT = 4;
const CAPACITY_EXPONENT = { variety: 1, large: 2, strong: 3 } as const;
const ALOLA_ANCHORS = [
  [1, 'Altar of the Sunne'],
  [15, 'Altar of the Moone'],
] as const;

interface Candidate {
  key: string;
  stop: TourStopDraft;
  city: number;
  x: number;
  y: number;
  population: number;
}

interface TourPathRequest {
  region_id: number;
  alola: boolean;
  locks: readonly TourPathLock[];
  new_venues: readonly TourVenueProposal[];
  capacity_preference?: TourPathInput['capacity_preference'];
}

const unitCoordinate = (value: number | null): value is number =>
  value !== null && Number.isFinite(value) && value >= 0 && value <= 1;
const positioned = (x: number | null, y: number | null): boolean =>
  unitCoordinate(x) && unitCoordinate(y);
const distance = (a: Candidate, b: Candidate): number => Math.hypot(a.x - b.x, a.y - b.y);

export function validateTourVenueProposals(
  proposals: readonly TourVenueProposal[],
  cities: readonly TourVenueCity[],
  regionId: number,
): string[] {
  const issues: string[] = [],
    keys = new Set<string>(),
    cityIds = new Set<number>();
  for (const proposal of proposals) {
    const city = cities.find((city) => city.id === proposal.city_id && city.region_id === regionId);
    if (keys.has(proposal.key) || cityIds.has(proposal.city_id))
      issues.push('New venue keys and cities must be unique.');
    keys.add(proposal.key);
    cityIds.add(proposal.city_id);
    if (
      !city ||
      city.population < MIN_TOUR_VENUE_CITY_POPULATION ||
      !positioned(city.x_coordinate, city.y_coordinate)
    ) {
      issues.push(
        `New venue ${proposal.key} needs a positioned city in the host region, population at least ${MIN_TOUR_VENUE_CITY_POPULATION.toLocaleString()}, with no existing stadium.`,
      );
    }
    if (
      !proposal.name.trim() ||
      proposal.capacity < TOUR_VENUE_CAPACITY.min ||
      proposal.capacity > TOUR_VENUE_CAPACITY.max
    )
      issues.push('New venue names must be nonblank and capacities between 30,000 and 60,000.');
  }
  return issues;
}

function pathDistance(path: readonly Candidate[]): number {
  return path.slice(1).reduce((sum, candidate, index) => sum + distance(path[index], candidate), 0);
}

/** The remaining stop closest to the previous one, pulled toward the next reserved stop. */
function nearestStop(
  remaining: readonly Candidate[],
  previous: Candidate | undefined,
  reserved: ReadonlyMap<number, Candidate>,
  ordinal: number,
): Candidate | undefined {
  const anchor = [...reserved.entries()].find(([position]) => position > ordinal);
  const cost = (candidate: Candidate): number =>
    (previous ? distance(previous, candidate) : 0) +
    (anchor ? distance(candidate, anchor[1]) / (anchor[0] - ordinal) : 0);
  const [head, ...rest] = remaining;
  return rest.reduce(
    (closest, candidate) => (cost(candidate) < cost(closest) ? candidate : closest),
    head,
  );
}

/** Nearest-neighbour path from `first`, keeping reserved stops in place. */
function greedyPath(
  first: Candidate | undefined,
  free: readonly Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
): Candidate[] {
  const remaining = [...free];
  const path: Candidate[] = [];
  for (let ordinal = 1; ordinal <= STOPS; ordinal += 1) {
    const fixed = reserved.get(ordinal);
    const next =
      fixed ??
      (remaining.length === free.length
        ? first
        : nearestStop(remaining, path.at(-1), reserved, ordinal));
    if (!next) throw new Error('Route ran out of candidate stops.');
    if (!fixed) remaining.splice(remaining.indexOf(next), 1);
    path.push(next);
  }
  return path;
}

/** Every swap of two unlocked stops, plus the reversal between them when no lock lies inside. */
function neighbours(
  path: readonly Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
): Candidate[][] {
  const positions = [...reserved.keys()];
  const moves: Candidate[][] = [];
  for (let left = 0; left < STOPS - 1; left += 1) {
    for (let right = left + 1; right < STOPS; right += 1) {
      if (reserved.has(left + 1) || reserved.has(right + 1)) continue;
      const swapped = [...path];
      [swapped[left], swapped[right]] = [swapped[right], swapped[left]];
      moves.push(swapped);
      if (positions.some((position) => position > left && position <= right + 1)) continue;
      moves.push([
        ...path.slice(0, left),
        ...path.slice(left, right + 1).reverse(),
        ...path.slice(right + 1),
      ]);
    }
  }
  return moves;
}

/** The shortest strictly improving neighbour, or null when none improves. */
function bestNeighbour(
  path: Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
): Candidate[] | null {
  let best: Candidate[] | null = null;
  let bestDistance = pathDistance(path);
  for (const candidate of neighbours(path, reserved)) {
    const length = pathDistance(candidate);
    if (length < bestDistance - 1e-9) {
      best = candidate;
      bestDistance = length;
    }
  }
  return best;
}

function improvePath(path: Candidate[], reserved: ReadonlyMap<number, Candidate>): Candidate[] {
  let current = path;
  for (let pass = 0; pass < STOPS * STOPS; pass += 1) {
    const improved = bestNeighbour(current, reserved);
    if (!improved) break;
    current = improved;
  }
  return current;
}

// Open-path TSP heuristic: explore starting stops, then improve without moving locks.
function orderStops(
  selected: readonly Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
): Candidate[] {
  const locked = new Set(reserved.values());
  const free = selected.filter((candidate) => !locked.has(candidate));
  let best: Candidate[] = [];
  let bestDistance = Infinity;
  for (const first of free.length ? free : [undefined]) {
    const path = improvePath(greedyPath(first, free, reserved), reserved);
    const length = pathDistance(path);
    if (length < bestDistance - 1e-9) {
      best = path;
      bestDistance = length;
    }
  }
  return best;
}

function venueCandidates(
  venues: readonly TourVenue[],
  cities: readonly TourVenueCity[],
  input: TourPathRequest,
) {
  const regional = venues.filter((venue) => venue.region_id === input.region_id);
  const missing =
    regional.length -
    regional.filter((venue) => positioned(venue.x_coordinate, venue.y_coordinate)).length;
  const candidates: Candidate[] = regional.flatMap((venue) => {
    const { x_coordinate: x, y_coordinate: y } = venue;
    if (!unitCoordinate(x) || !unitCoordinate(y)) return [];
    const stop = {
      ordinal: 0,
      stadium_id: venue.id,
      scheduled_on: null,
      venue_name: venue.name,
      city_name: venue.city_name,
      capacity: venue.capacity,
    };
    return [
      {
        key: `stadium:${venue.id}`,
        city: venue.city_id,
        x,
        y,
        population: venue.population ?? 0,
        stop,
      },
    ];
  });
  for (const proposal of input.new_venues) {
    const city = cities.find((entry) => entry.id === proposal.city_id);
    const { x_coordinate: x, y_coordinate: y } = city ?? { x_coordinate: null, y_coordinate: null };
    if (!city || !unitCoordinate(x) || !unitCoordinate(y))
      throw new Error(`New venue ${proposal.key} has no positioned city`);
    candidates.push({
      key: `new:${proposal.key}`,
      city: city.id,
      x,
      y,
      population: city.population,
      stop: {
        ordinal: 0,
        stadium_id: null,
        venue_key: proposal.key,
        scheduled_on: null,
        venue_name: proposal.name,
        city_name: city.name,
        capacity: proposal.capacity,
      },
    });
  }
  return { candidates, missing };
}

function reserveStop(
  reserved: Map<number, Candidate>,
  ordinal: number,
  candidate: Candidate | undefined,
): void {
  if (!candidate) {
    throw new Error(
      `Stop ${ordinal}: locked/required venue is missing, in another region or lacks valid coordinates.`,
    );
  }
  if (
    reserved.has(ordinal) ||
    [...reserved.values()].some((value) => value.key === candidate.key)
  ) {
    throw new Error('Route locks must use different stops and venues.');
  }
  reserved.set(ordinal, candidate);
}

/** Alola tours open at the Altar of the Sunne and close at the Altar of the Moone. */
function reserveAlolaAnchors(
  candidates: readonly Candidate[],
  reserved: Map<number, Candidate>,
): void {
  for (const [ordinal, name] of ALOLA_ANCHORS) {
    const anchors = candidates.filter(
      (candidate) => candidate.stop.stadium_id !== null && candidate.stop.venue_name === name,
    );
    if (anchors.length !== 1)
      throw new Error(
        `Alola needs exactly one positioned ${name}; resolve its identity/coordinates first.`,
      );
    const locked = reserved.get(ordinal);
    if (locked && locked.key !== anchors[0].key)
      throw new Error(`Alola stop ${ordinal} is reserved for ${name}.`);
    if (!locked) reserveStop(reserved, ordinal, anchors[0]);
  }
}

function reserveStops(
  candidates: readonly Candidate[],
  input: TourPathRequest,
): Map<number, Candidate> {
  const reserved = new Map<number, Candidate>();
  for (const lock of input.locks) {
    if (!Number.isInteger(lock.ordinal) || lock.ordinal < 1 || lock.ordinal > STOPS)
      throw new Error('Lock stops must be 1–15.');
    if ((lock.stadium_id === null) !== (lock.venue_key !== undefined)) {
      throw new Error('Each route lock must identify exactly one existing or proposed venue.');
    }
    const key =
      lock.stadium_id === null ? `new:${lock.venue_key ?? ''}` : `stadium:${lock.stadium_id}`;
    reserveStop(
      reserved,
      lock.ordinal,
      candidates.find((candidate) => candidate.key === key),
    );
  }
  if (input.alola) reserveAlolaAnchors(candidates, reserved);
  return reserved;
}

/**
 * Fills the route by capacity-weighted draws: each city's largest stadium first,
 * with the most populous cities doubled, then revisits when cities run out.
 */
function selectStops(
  candidates: readonly Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
  random: () => number,
  capacityPreference: TourPathInput['capacity_preference'],
): Candidate[] {
  const largest = new Map<number, Candidate>();
  for (const candidate of candidates) {
    const existing = largest.get(candidate.city);
    if (!existing || (candidate.stop.capacity ?? 0) > (existing.stop.capacity ?? 0))
      largest.set(candidate.city, candidate);
  }
  const major = new Set(
    [...largest.values()]
      .sort((a, b) => b.population - a.population)
      .slice(0, MAJOR_CITY_COUNT)
      .map((candidate) => candidate.city),
  );
  const weight = (candidate: Candidate): number =>
    (Math.max(candidate.stop.capacity ?? 0, 5000) / 30000) ** CAPACITY_EXPONENT[capacityPreference] *
    (major.has(candidate.city) ? 2 : 1);
  const selected = [...reserved.values()];
  const seenCities = new Set(selected.map((candidate) => candidate.city));
  while (selected.length < STOPS) {
    const unique = [...largest.values()].filter((candidate) => !seenCities.has(candidate.city));
    const available = unique.length
      ? unique
      : candidates.filter((candidate) => !selected.includes(candidate));
    const next = pickWeighted(available, weight, random);
    if (!next) throw new Error('Route ran out of candidate stops.');
    selected.push(next);
    seenCities.add(next.city);
  }
  return selected;
}

export function generateTourPath(
  venues: readonly TourVenue[],
  cities: readonly TourVenueCity[],
  input: TourPathRequest,
  random: () => number,
): TourPathProposal {
  const proposalIssues = validateTourVenueProposals(input.new_venues, cities, input.region_id);
  if (proposalIssues.length) throw new Error(proposalIssues.join(' '));
  const { candidates, missing } = venueCandidates(venues, cities, input);
  const warnings = missing
    ? [`Excluded ${missing} existing venues with missing/invalid normalized city coordinates.`]
    : [];
  const reserved = reserveStops(candidates, input);
  if (candidates.length < STOPS) {
    throw new Error(
      `Full potential route needs 15 distinct positioned venues; only ${candidates.length} are available. Add reviewed venues or supply an explicit shorter itinerary; no venues were created.`,
    );
  }
  const selected = selectStops(candidates, reserved, random, input.capacity_preference ?? 'large');
  const path = orderStops(selected, new Map([...reserved.entries()].sort(([a], [b]) => a - b)));
  const used = new Set(path.map((candidate) => candidate.stop.venue_key));
  const visitedCities = new Set(selected.map((candidate) => candidate.city)).size;
  if (visitedCities < STOPS) {
    warnings.push(
      `Route repeats ${STOPS - visitedCities} city visit(s): fixed locks/anchors or too few distinct stadium cities require revisits. Fallback revisits may use smaller venues.`,
    );
  }
  if (input.locks.length) {
    warnings.push(
      `Your ${input.locks.length} locked stop(s) keep their venues and positions. Unlock them to replace or reorder them.`,
    );
  }
  warnings.push(
    "Unlocked first visits use each city's largest stadium and favor large capacities. Stop order is distance-optimized with locks/Alola anchors preserved; this is an open-path heuristic, not a guaranteed global optimum or a road/ferry travel model.",
  );
  return {
    stops: path.map((candidate, index) => ({ ...candidate.stop, ordinal: index + 1 })),
    new_venues: input.new_venues.filter((proposal) => used.has(proposal.key)),
    warnings,
    distance: pathDistance(path),
  };
}
