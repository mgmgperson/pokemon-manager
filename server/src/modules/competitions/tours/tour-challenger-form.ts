import { readDataFile } from '../../../infrastructure/data-files';
import type { TitleKind, TitleScopeKey, TitleTrainer } from '../title-history/title-history.types';
import { scopeKey, type ReignDraft } from '../title-history/title-history.validation';
import { reignYears } from '../title-history/title-history.years';
import type { TourParticipation } from './tour-matchups';
import type { TourState } from './tour.repository';
import { sourceRows } from './tour-title-change';

// How strong a trainer was in a past year: the author's ranking lists where one is near,
// otherwise an estimate from other years' ranks, seats held and conference wins.

/** One of the author's world ranking lists, best first. */
interface RankingList {
  year: number;
  names: string[];
}
const RANKING_LISTS: RankingList[] = readDataFile('reference/historical-rankings.json');

/** Lists this many years away still count as the trainer's actual rank. */
const NEAR_YEARS = 2;
// Measured on the lists: ranks move about 6 places a year, listed Elite Four members have a
// median rank of 39 and Champions 9, and recent conference winners sit around 200.
const YEARLY_DRIFT = 6;
const SEAT_RANKS: Record<TitleKind, number> = { grand_champion: 1, champion: 9, elite_four: 39 };
const WINNER_RANK = 200;
/** Titles from before a region was recognized say nothing about world-level form (WORLD.md, PWTR). */
const RECOGNIZED_FROM: Record<string, number> = { Archenland: 2036 };
export const recognizedFrom = (regionName: string): number => RECOGNIZED_FROM[regionName] ?? 0;

/** `seated`: already holds a title that year. `retired`: no longer competing by then. */
export type Standing = 'available' | 'seated' | 'retired';

export interface ChallengerForm {
  /** Known or estimated world rank; lower is better. */
  rank: number;
  label: string;
  standing: Standing;
  /** First year with a rank, title or conference result; Infinity without any. */
  firstSeen: number;
}

interface Seat {
  kind: TitleKind;
  start: number;
  end: number;
}
interface ListedRank {
  year: number;
  rank: number;
}
export interface FormEvidence {
  year: number;
  seats: Map<number, Seat[]>;
  listed: Map<string, ListedRank[]>;
  /** Names shared by several trainers, whose listed rank cannot be attributed. */
  sharedNames: Set<string>;
  /** Years of every recorded conference result, in any region; later ones show a career ran on. */
  resultYears: Map<number, number[]>;
}

const normalized = (name: string): string => name.trim().toLocaleLowerCase();
const yearOf = (date: string): number => Number(date.slice(0, 4));

function append<Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value): void {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

function reignSpan(reign: ReignDraft): { start: number; end: number } | null {
  const years = reignYears(reign);
  const start = reign.starts_on ? yearOf(reign.starts_on) : years.starts_year;
  if (start === undefined) return null;
  const end = reign.ends_on ? yearOf(reign.ends_on) : years.ends_year;
  return { start, end: end ?? Infinity };
}

export function readFormEvidence(
  state: TourState,
  participation: readonly TourParticipation[],
  asOf: string,
): FormEvidence {
  const { title } = state;
  const seats = new Map<number, Seat[]>();
  const scopes = new Map<string, TitleScopeKey>(
    [...title.scopes, ...(state.history?.history.draft.scopes ?? [])].map((scope) => [
      scopeKey(scope),
      { kind: scope.kind, region_id: scope.region_id },
    ]),
  );
  for (const scope of scopes.values()) {
    const region = title.regions.find((entry) => entry.id === scope.region_id);
    const recognized = recognizedFrom(region?.name ?? '');
    for (const reign of sourceRows(state, scope)) {
      const span = reignSpan(reign);
      if (span && span.end >= recognized && reign.trainer_id !== null) append(seats, reign.trainer_id, { kind: scope.kind, ...span });
    }
  }
  const listed = new Map<string, ListedRank[]>();
  for (const { year, names } of RANKING_LISTS) {
    names.forEach((name, index) => {
      append(listed, normalized(name), { year, rank: index + 1 });
    });
  }
  const seen = new Set<string>();
  const sharedNames = new Set<string>();
  for (const trainer of title.trainers) {
    const name = normalized(trainer.name);
    if (seen.has(name)) sharedNames.add(name);
    seen.add(name);
  }
  const resultYears = new Map<number, number[]>();
  for (const row of participation) {
    append(resultYears, row.trainer_id, yearOf(row.on_date));
  }
  return { year: yearOf(asOf), seats, listed, sharedNames, resultYears };
}

/** Years between the lookup year and a seat; 0 while it was held. */
const yearsFromSeat = (seat: Seat, year: number): number => Math.max(0, seat.start - year, year - seat.end);

/** Missing from a nearby list means ranking below its last place, less a year's drift per year away. */
function unlistedFloor(year: number): number {
  const floors = RANKING_LISTS.map((list) => ({ away: Math.abs(list.year - year), depth: list.names.length }))
    .filter((list) => list.away <= NEAR_YEARS)
    .map((list) => list.depth + 1 - YEARLY_DRIFT * list.away);
  return Math.max(1, ...floors);
}

function rankAt(
  year: number,
  listed: readonly ListedRank[],
  seats: readonly Seat[],
  winYears: readonly number[],
): Pick<ChallengerForm, 'rank' | 'label'> {
  const distance = (entry: ListedRank): number => Math.abs(entry.year - year);
  const nearest = [...listed].sort((a, b) => distance(a) - distance(b) || a.rank - b.rank).at(0);
  if (nearest && distance(nearest) <= NEAR_YEARS) {
    return { rank: nearest.rank, label: `#${nearest.rank} (${nearest.year})` };
  }
  const estimates = [
    ...listed.map((entry) => entry.rank + YEARLY_DRIFT * distance(entry)),
    ...seats.map((seat) => SEAT_RANKS[seat.kind] + YEARLY_DRIFT * yearsFromSeat(seat, year)),
    ...winYears.map((winYear) => WINNER_RANK + YEARLY_DRIFT * Math.abs(year - winYear)),
  ];
  const rank = Math.max(unlistedFloor(year), Math.min(...estimates));
  if (rank >= WINNER_RANK) return { rank, label: 'unranked' };
  return { rank, label: `est. #${Math.max(5, Math.round(rank / 5) * 5)}` };
}

export function challengerForm(
  evidence: FormEvidence,
  trainer: TitleTrainer,
  records: readonly TourParticipation[],
): ChallengerForm {
  const { year } = evidence;
  const name = normalized(trainer.name);
  const seats = evidence.seats.get(trainer.id) ?? [];
  const listed = evidence.sharedNames.has(name) ? [] : (evidence.listed.get(name) ?? []);
  const winYears = records.filter((row) => row.winner === 1).map((row) => yearOf(row.on_date));
  const otherYears = [...listed.map((entry) => entry.year), ...(evidence.resultYears.get(trainer.id) ?? [])];
  const lastSeen = Math.max(...seats.map((seat) => seat.end), ...otherYears);
  const firstSeen = Math.min(...seats.map((seat) => seat.start), ...otherYears);
  let standing: Standing = 'available';
  if (seats.some((seat) => yearsFromSeat(seat, year) === 0)) standing = 'seated';
  else if (!trainer.active && lastSeen < year) standing = 'retired';
  return { ...rankAt(year, listed, seats, winYears), standing, firstSeen };
}
