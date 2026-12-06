import type {
  TourPathLock,
  TourPathProposal,
  TourStopDraft,
  TourVenue,
  TourVenueCity,
  TourVenueProposal,
} from '../../modules/competitions/tours/tour.types';

export const MIN_TOUR_VENUE_CITY_POPULATION = 500000;
export const TOUR_VENUE_CAPACITY = { min: 30000, max: 60000 };
const STOPS = 15;
type Candidate = {
  key: string;
  stop: TourStopDraft;
  city: number;
  x: number;
  y: number;
  population: number;
};
const positioned = (x: unknown, y: unknown): boolean =>
  typeof x === 'number' &&
  typeof y === 'number' &&
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  x >= 0 &&
  x <= 1 &&
  y >= 0 &&
  y <= 1;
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

function choose(
  candidates: readonly Candidate[],
  weight: (candidate: Candidate) => number,
  random: () => number,
): Candidate {
  const weighted = candidates.map((candidate) => ({ candidate, weight: weight(candidate) }));
  let draw = random() * weighted.reduce((sum, choice) => sum + choice.weight, 0);
  for (const choice of weighted) {
    draw -= choice.weight;
    if (draw < 0) return choice.candidate;
  }
  return weighted[weighted.length - 1].candidate;
}

function pathDistance(path: readonly Candidate[]): number {
  return path.slice(1).reduce((sum, candidate, index) => sum + distance(path[index], candidate), 0);
}

// Open-path TSP heuristic: explore starting stops, then improve without moving locks.
function orderStops(
  selected: readonly Candidate[],
  reserved: ReadonlyMap<number, Candidate>,
): Candidate[] {
  const free = selected.filter((candidate) => ![...reserved.values()].includes(candidate));
  let best: Candidate[] = [],
    bestDistance = Infinity;
  for (const first of free.length ? free : [undefined]) {
    const remaining = [...free],
      path: Candidate[] = [];
    for (let ordinal = 1; ordinal <= STOPS; ordinal++) {
      let next = reserved.get(ordinal);
      if (!next) {
        if (remaining.length === free.length) next = first;
        else {
          const previous = path[path.length - 1];
          const anchor = [...reserved.entries()].find(([position]) => position > ordinal);
          const cost = (candidate: Candidate): number =>
            (previous ? distance(previous, candidate) : 0) +
            (anchor ? distance(candidate, anchor[1]) / (anchor[0] - ordinal) : 0);
          next = remaining.reduce((closest, candidate) =>
            cost(candidate) < cost(closest) ? candidate : closest,
          );
        }
        remaining.splice(remaining.indexOf(next!), 1);
      }
      path.push(next!);
    }
    let current = path,
      currentDistance = pathDistance(path);
    for (let pass = 0; pass < STOPS * STOPS; pass++) {
      let improved = current,
        improvedDistance = currentDistance;
      for (let left = 0; left < STOPS - 1; left++) {
        if (reserved.has(left + 1)) continue;
        for (let right = left + 1; right < STOPS; right++) {
          if (reserved.has(right + 1)) continue;
          const swapped = [...current];
          [swapped[left], swapped[right]] = [swapped[right], swapped[left]];
          const reversed = ![...reserved.keys()].some(
            (position) => position > left && position <= right + 1,
          )
            ? [
                ...current.slice(0, left),
                ...current.slice(left, right + 1).reverse(),
                ...current.slice(right + 1),
              ]
            : null;
          for (const candidate of reversed ? [swapped, reversed] : [swapped]) {
            const length = pathDistance(candidate);
            if (length < improvedDistance - 1e-9) {
              improved = candidate;
              improvedDistance = length;
            }
          }
        }
      }
      if (improved === current) break;
      current = improved;
      currentDistance = improvedDistance;
    }
    if (currentDistance < bestDistance - 1e-9) {
      best = current;
      bestDistance = currentDistance;
    }
  }
  return best;
}

export function generateTourPath(
  venues: readonly TourVenue[],
  cities: readonly TourVenueCity[],
  input: {
    region_id: number;
    alola: boolean;
    locks: readonly TourPathLock[];
    new_venues: readonly TourVenueProposal[];
  },
  random: () => number,
): TourPathProposal {
  const proposalIssues = validateTourVenueProposals(input.new_venues, cities, input.region_id);
  if (proposalIssues.length) throw new Error(proposalIssues.join(' '));
  const regional = venues.filter((venue) => venue.region_id === input.region_id);
  const missing = regional.filter((venue) => !positioned(venue.x_coordinate, venue.y_coordinate));
  const warnings = missing.length
    ? [
        `Excluded ${missing.length} existing venues with missing/invalid normalized city coordinates.`,
      ]
    : [];
  const candidates: Candidate[] = regional
    .filter((venue) => positioned(venue.x_coordinate, venue.y_coordinate))
    .map((venue) => ({
      key: `stadium:${venue.id}`,
      city: venue.city_id ?? venue.id,
      x: venue.x_coordinate!,
      y: venue.y_coordinate!,
      population: venue.population ?? 0,
      stop: {
        ordinal: 0,
        stadium_id: venue.id,
        scheduled_on: null,
        venue_name: venue.name,
        city_name: venue.city_name,
        capacity: venue.capacity,
      },
    }));
  for (const proposal of input.new_venues) {
    const city = cities.find((city) => city.id === proposal.city_id)!;
    candidates.push({
      key: `new:${proposal.key}`,
      city: city.id,
      x: city.x_coordinate!,
      y: city.y_coordinate!,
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
  const reserved = new Map<number, Candidate>();
  function reserve(ordinal: number, candidate: Candidate | undefined): void {
    if (!candidate)
      throw new Error(
        `Stop ${ordinal}: locked/required venue is missing, in another region or lacks valid coordinates.`,
      );
    if (
      reserved.has(ordinal) ||
      [...reserved.values()].some((value) => value.key === candidate.key)
    )
      throw new Error('Route locks must use different stops and venues.');
    reserved.set(ordinal, candidate);
  }
  for (const lock of input.locks) {
    if (!Number.isInteger(lock.ordinal) || lock.ordinal < 1 || lock.ordinal > STOPS)
      throw new Error('Lock stops must be 1–15.');
    if ((lock.stadium_id === null) !== (lock.venue_key !== undefined))
      throw new Error('Each route lock must identify exactly one existing or proposed venue.');
    reserve(
      lock.ordinal,
      candidates.find(
        (candidate) =>
          candidate.key ===
          (lock.stadium_id === null ? `new:${lock.venue_key}` : `stadium:${lock.stadium_id}`),
      ),
    );
  }
  if (input.alola) {
    for (const [ordinal, name] of [
      [1, 'Altar of the Sunne'],
      [15, 'Altar of the Moone'],
    ] as const) {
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
      if (!locked) reserve(ordinal, anchors[0]);
    }
  }
  if (candidates.length < STOPS)
    throw new Error(
      `Full potential route needs 15 distinct positioned venues; only ${candidates.length} are available. Add reviewed venues or supply an explicit shorter itinerary; no venues were created.`,
    );
  const largest = new Map<number, Candidate>();
  for (const candidate of candidates) {
    const existing = largest.get(candidate.city);
    if (!existing || (candidate.stop.capacity ?? 0) > (existing.stop.capacity ?? 0))
      largest.set(candidate.city, candidate);
  }
  const major = new Set(
    [...largest.values()]
      .sort((a, b) => b.population - a.population)
      .slice(0, 4)
      .map((candidate) => candidate.city),
  );
  const selected = [...reserved.values()],
    seenCities = new Set(selected.map((candidate) => candidate.city));
  const weight = (candidate: Candidate): number =>
    (Math.max(candidate.stop.capacity ?? 0, 5000) / 30000) ** 2 *
    (major.has(candidate.city) ? 2 : 1);
  while (selected.length < STOPS) {
    const unique = [...largest.values()].filter((candidate) => !seenCities.has(candidate.city));
    const available = unique.length
      ? unique
      : candidates.filter((candidate) => !selected.includes(candidate));
    const next = choose(available, weight, random);
    selected.push(next);
    seenCities.add(next.city);
  }
  const path = orderStops(selected, new Map([...reserved.entries()].sort(([a], [b]) => a - b)));
  const used = new Set(path.map((candidate) => candidate.stop.venue_key));
  if (seenCities.size < STOPS)
    warnings.push(
      `Route repeats ${STOPS - seenCities.size} city visit(s): fixed locks/anchors or too few distinct stadium cities require revisits. Fallback revisits may use smaller venues.`,
    );
  if (input.locks.length)
    warnings.push(
      `Your ${input.locks.length} locked stop(s) keep their venues and positions. Unlock them to replace or reorder them.`,
    );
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
