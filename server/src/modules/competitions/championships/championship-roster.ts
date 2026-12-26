import { seededRandom } from '../../../generators/locationPopulationGenerator';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { availableTitleScopes, regionName } from '../title-history/title-history.lookup';
import { challengerForm, readFormEvidence, recognizedFrom } from '../tours/tour-challenger-form';
import { savedChanges, seatRowsOf } from '../tours/tour-continuity';
import { ageOn, type TourParticipation } from '../tours/tour-matchups';
import { seatSpan, startYear } from '../tours/tour-seat-timeline';
import type { TourState } from '../tours/tour.repository';

// Who could have entered a Regional Championship in a past year, and how good they were then.

/** A title held for part of the year, in whole months. */
interface HeldSeat {
  scope: TitleScopeKey;
  from: number;
  to: number;
}
export interface Contender {
  id: number;
  name: string;
  homeRegionId: number;
  birthdate: string;
  /** Estimated world rank that year; lower is better. */
  rank: number;
  /** Such as `#18 (2012)` or `unranked`. */
  rankLabel: string;
  seats: HeldSeat[];
  /** The month of their first title or championship win anywhere, as YYYY-MM. */
  honouredSince: string | null;
  /** Their home region had not joined the league system yet. */
  unrecognized: boolean;
}

const MIN_AGE = 10;
/** Without any record, inactive trainers are assumed to have stopped by this age. */
const UNRECORDED_MAX_AGE = 50;
/** Saved winners were 24 to 56 in the 1990s, with a median of 31; now 13 to 37, around 20. */
const PRIME = { early: { year: 1996, from: 22, to: 45 }, late: { year: 2015, from: 17, to: 28 } };
const AGEING = 1.1;
/** Where even the best begin (author: starting at 10 is easy, reaching the top is very hard). */
const BEGINNER_RANK = 15000;
/** Trainers are half way to their prime this many years before it, along an S-curve this wide. */
const GROWING = { before: 3, spread: 1.3 };
/** Some bloom up to this many years early, others as late. */
const BLOOM_YEARS = 2.5;

/** The age a trainer reaches their prime. Whoever won young was in it by then, which sets prodigies apart. */
function primeAge({ id, birthdate }: { id: number; birthdate: string }, usual: number, honouredSince: string | null): number {
  const random = seededRandom(`bloom:${String(id)}`);
  const bloom = usual + (random() + random() - 1) * BLOOM_YEARS;
  return honouredSince === null ? bloom : Math.min(bloom, Number(honouredSince.slice(0, 4)) - Number(birthdate.slice(0, 4)));
}

/** Estimated rank at an age, growing from a beginner's into the career best and then fading. */
function rankAtAge(best: number, age: number, prime: { from: number; to: number }): number {
  const grown = 1 / (1 + Math.exp((prime.from - GROWING.before - age) / GROWING.spread));
  return Math.max(best, BEGINNER_RANK) ** (1 - grown) * best ** grown * AGEING ** Math.max(0, age - prime.to);
}

/** The usual start and end of a trainer's prime that year. */
function usualPrime(year: number): { from: number; to: number } {
  const { early, late } = PRIME;
  const share = Math.min(1, Math.max(0, (year - early.year) / (late.year - early.year)));
  return { from: early.from + (late.from - early.from) * share, to: early.to + (late.to - early.to) * share };
}

/** Below this an estimate from the rating alone says too little to show. */
const SHOWN_RANK = 500;
const roughRank = (rank: number): string =>
  rank > SHOWN_RANK ? 'unranked' : `about #${String(Math.max(10, Math.round(rank / 10) * 10))}`;

const KIND_LABELS: Record<TitleScopeKey['kind'], string> = {
  grand_champion: 'Grand Champion',
  champion: 'Champion',
  elite_four: 'E4',
};
export const seatLabel = (state: TourState, { kind, region_id }: TitleScopeKey): string =>
  region_id === null ? KIND_LABELS[kind] : `${regionName(state.title, region_id)} ${KIND_LABELS[kind]}`;

function heldSeats(state: TourState, year: number): Map<number, HeldSeat[]> {
  const timeline = { rows: seatRowsOf(state), changes: savedChanges(state) };
  const held = new Map<number, HeldSeat[]>();
  for (const scope of availableTitleScopes(state.title)) {
    for (const row of timeline.rows(scope)) {
      const span = row.trainer_id === null ? null : seatSpan(timeline, scope, row, year);
      if (!span || row.trainer_id === null) continue;
      const seats = held.get(row.trainer_id) ?? [];
      held.set(row.trainer_id, [...seats, { scope, from: Math.floor(span.from), to: Math.floor(span.to) }]);
    }
  }
  return held;
}

const earlier = (a: string | undefined, b: string): string => (a !== undefined && a < b ? a : b);

function firstHonours(state: TourState, participation: readonly TourParticipation[]): Map<number, string> {
  const first = new Map<number, string>();
  const note = (id: number, month: string): void => {
    first.set(id, earlier(first.get(id), month));
  };
  for (const row of participation) if (row.winner === 1) note(row.trainer_id, row.on_date.slice(0, 7));
  const rows = seatRowsOf(state);
  for (const row of availableTitleScopes(state.title).flatMap((scope) => rows(scope))) {
    const start = row.starts_on ? row.starts_on.slice(0, 7) : startYear(row);
    if (row.trainer_id !== null && start !== undefined) note(row.trainer_id, String(start));
  }
  return first;
}

/** Whoever holds a seat from the region's first day on. */
export function foundersOf(state: TourState, region: string): { trainer_id: number; region_id: number }[] {
  const rows = seatRowsOf(state);
  const seats = availableTitleScopes(state.title)
    .filter((scope) => scope.region_id !== null && regionName(state.title, scope.region_id) === region)
    .flatMap((scope) => rows(scope).map((row) => ({ ...row, region_id: scope.region_id, start: startYear(row) })));
  const first = Math.min(...seats.map(({ start }) => start ?? Infinity));
  return seats.flatMap(({ trainer_id: id, region_id: regionId, start }) =>
    id !== null && regionId !== null && start === first ? [{ trainer_id: id, region_id: regionId }] : [],
  );
}

export const holdsAt = ({ seats }: Contender, month: number): HeldSeat[] =>
  seats.filter((seat) => seat.from <= month && month <= seat.to);

export type HomeAndPeak = ReadonlyMap<number, { regionId: number; peak: number | null }>;

/** Everyone who may have been competing that year, best first. */
export function yearRoster(
  state: TourState,
  participation: readonly TourParticipation[],
  homes: HomeAndPeak,
  year: number,
): Contender[] {
  const asOf = `${String(year)}-12-31`;
  const evidence = readFormEvidence(state, participation, asOf);
  const records = Map.groupBy(participation.filter((row) => row.on_date <= asOf), (row) => row.trainer_id);
  const seats = heldSeats(state, year);
  const honours = firstHonours(state, participation);
  const competing = state.title.trainers.flatMap((trainer) => {
    const home = homes.get(trainer.id);
    const age = ageOn(trainer, asOf);
    if (!home || !trainer.birthdate || age === null || age < MIN_AGE) return [];
    const form = challengerForm(evidence, trainer, records.get(trainer.id) ?? []);
    const recorded = Number.isFinite(form.firstSeen);
    // No peak rating marks someone who never battled, unless a title or a win says otherwise (author).
    if (home.peak === null && !recorded) return [];
    if (!trainer.active && (recorded ? form.standing === 'retired' : age > UNRECORDED_MAX_AGE)) return [];
    return [{ trainer, birthdate: trainer.birthdate, home, form, age }];
  });
  const peaks = competing.map(({ home }) => home.peak ?? 0).sort((a, b) => b - a);
  const placeOf = new Map<number, number>();
  peaks.forEach((peak, index) => {
    if (!placeOf.has(peak)) placeOf.set(peak, index + 1);
  });
  const usual = usualPrime(year);
  return competing
    .map(({ trainer, birthdate, home, form, age }): Contender => {
      const position = placeOf.get(home.peak ?? 0) ?? peaks.length;
      const held = seats.get(trainer.id) ?? [];
      // A nearby ranking list is the author's own word, and a title speaks for itself.
      const known = form.label.startsWith('#') || held.length > 0;
      const honouredSince = honours.get(trainer.id) ?? null;
      const prime = { ...usual, from: primeAge({ id: trainer.id, birthdate }, usual.from, honouredSince) };
      const rank = known ? form.rank : rankAtAge(Math.min(form.rank, position), age, prime);
      const label = form.label === 'unranked' ? roughRank(rank) : form.label;
      return {
        id: trainer.id,
        name: trainer.name,
        homeRegionId: home.regionId,
        birthdate,
        rank,
        rankLabel: label,
        seats: held,
        honouredSince,
        unrecognized: year < recognizedFrom(regionName(state.title, home.regionId)),
      };
    })
    .sort((a, b) => a.rank - b.rank || a.id - b.id);
}

export const ageInMonth = (birthdate: string, year: number, month: number): number =>
  year - Number(birthdate.slice(0, 4)) - Number(month < Number(birthdate.slice(5, 7)));

export const oldEnough = ({ birthdate }: Contender, year: number, month: number): boolean =>
  ageInMonth(birthdate, year, month) >= MIN_AGE;
