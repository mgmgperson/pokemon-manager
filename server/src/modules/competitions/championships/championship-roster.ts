import { seededRandom } from '../../../generators/locationPopulationGenerator';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { availableTitleScopes, regionName } from '../title-history/title-history.lookup';
import { challengerForm, readFormEvidence, recognizedFrom } from '../tours/tour-challenger-form';
import { savedChanges, seatRowsOf } from '../tours/tour-continuity';
import { ageOn, type TourParticipation } from '../tours/tour-matchups';
import { seatSpan } from '../tours/tour-seat-timeline';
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
  /** Their home region had not joined the league system yet. */
  unrecognized: boolean;
}

const MIN_AGE = 10;
/** Without any record, inactive trainers are assumed to have stopped by this age. */
const UNRECORDED_MAX_AGE = 50;
/** Trainers without a rating or record fall somewhere in this part of that year's trainers. */
const UNRATED = { from: 0.05, to: 0.5 };
/** Saved winners were 24 to 56 in the 1990s, with a median of 31; now 13 to 37, around 20. */
const PRIME = { early: { year: 1996, from: 22, to: 45 }, late: { year: 2015, from: 17, to: 28 } };
const YOUTH_GROWTH = 1.25;
const AGEING = 1.1;

/** How far a career-best rating overstates the trainer at this age, as a factor on their rank. */
export function ageFactor(age: number, year: number): number {
  const { early, late } = PRIME;
  const share = Math.min(1, Math.max(0, (year - early.year) / (late.year - early.year)));
  const from = early.from + (late.from - early.from) * share;
  const to = early.to + (late.to - early.to) * share;
  return YOUTH_GROWTH ** Math.max(0, from - age) * AGEING ** Math.max(0, age - to);
}

/** The same place in the field every year for a trainer nothing is known about. */
const unratedPlace = (id: number, trainers: number): number =>
  trainers * (UNRATED.from + (UNRATED.to - UNRATED.from) * seededRandom(`unrated:${String(id)}`)());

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
  const competing = state.title.trainers.flatMap((trainer) => {
    const home = homes.get(trainer.id);
    const age = ageOn(trainer, asOf);
    if (!home || !trainer.birthdate || age === null || age < MIN_AGE) return [];
    const form = challengerForm(evidence, trainer, records.get(trainer.id) ?? []);
    const recorded = Number.isFinite(form.firstSeen);
    if (!trainer.active && (recorded ? form.standing === 'retired' : age > UNRECORDED_MAX_AGE)) return [];
    return [{ trainer, birthdate: trainer.birthdate, home, form, age }];
  });
  const peaks = competing.map(({ home }) => home.peak ?? 0).sort((a, b) => b - a);
  const placeOf = new Map<number, number>();
  peaks.forEach((peak, index) => {
    if (!placeOf.has(peak)) placeOf.set(peak, index + 1);
  });
  return competing
    .map(({ trainer, birthdate, home, form, age }): Contender => {
      const position = home.peak === null ? unratedPlace(trainer.id, peaks.length) : (placeOf.get(home.peak) ?? peaks.length);
      const held = seats.get(trainer.id) ?? [];
      // A nearby ranking list is the author's own word, and a title speaks for itself.
      const known = form.label.startsWith('#') || held.length > 0;
      const rank = known ? form.rank : Math.min(form.rank, position) * ageFactor(age, year);
      const rough = home.peak === null ? 'unrated' : roughRank(rank);
      const label = form.label === 'unranked' ? rough : form.label;
      return {
        id: trainer.id,
        name: trainer.name,
        homeRegionId: home.regionId,
        birthdate,
        rank,
        rankLabel: label,
        seats: held,
        unrecognized: year < recognizedFrom(regionName(state.title, home.regionId)),
      };
    })
    .sort((a, b) => a.rank - b.rank || a.id - b.id);
}

export const ageInMonth = (birthdate: string, year: number, month: number): number =>
  year - Number(birthdate.slice(0, 4)) - Number(month < Number(birthdate.slice(5, 7)));

export const oldEnough = ({ birthdate }: Contender, year: number, month: number): boolean =>
  ageInMonth(birthdate, year, month) >= MIN_AGE;
