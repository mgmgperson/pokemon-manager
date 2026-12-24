import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { RequestError } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { positiveIdSchema, scopeKey, type ReignDraft } from '../title-history/title-history.validation';
import { heldDuring, person, savedInYear, scopeLabel, type BatchPerson } from './tour-batch';
import { challengerChoice, seatSuggestions, type BatchChoice } from './tour-batch-suggestions';
import { drawMonth, tourMonthWeights } from './tour-calendar';
import { recognizedFrom } from './tour-challenger-form';
import { knownTours, type KnownTour, type KnownTours } from './tour-known-tours';
import { readParticipation, type TourParticipation } from './tour-matchups';
import { readTourState, type TourState } from './tour.repository';
import { movedUp, titleAbove } from './tour-seat-moves';
import { endYear, holdsIn, seatSpan, type SeatChange, type SeatRows } from './tour-seat-timeline';
import { seatRowsOf, savedChanges } from './tour-continuity';
import { orderGrandChanges, orderRegionChanges, USUAL_STAY, type MonthRules, type OrderedChange } from './tour-year-changes';

// Drafts every title tour of a run of years: the title changes in the reign history, then the
// defences around them. Years are drafted in order and remember who has already had a chance.

/** Keeps generating and saving a drafted run to a few minutes. */
const MAX_YEARS = 10;
const draftInput = z
  .strictObject({
    from: z.number().int().min(1900).max(2200),
    to: z.number().int().min(1900).max(2200),
    /** One region, null for the Grand title, or left out for everything. */
    region_id: positiveIdSchema.nullable().optional(),
    /** Off: the year's own conference winners are only offered as alternatives. */
    recent_winners: z.boolean().default(false),
  })
  .refine((input) => input.from <= input.to && input.to - input.from < MAX_YEARS);

export interface DraftTour {
  kind: 'change' | 'defence';
  scope: TitleScopeKey;
  label: string;
  /** Null when the history shows nobody losing the seat. */
  holder: BatchPerson | null;
  holderOptions: BatchPerson[];
  challenger: BatchChoice;
  alternatives: BatchChoice[];
  month: number;
  host_region_id: number;
  /** Off for a seat that was empty, where a tour is unlikely. */
  include: boolean;
  /** What the author should look at, if anything. */
  check: string | null;
}
export interface DraftGroup {
  year: number;
  /** Null for the Grand title. */
  region_id: number | null;
  /** Months that can hold a tour that year. */
  months: number[];
  tours: DraftTour[];
  saved: number;
  /** Top challengers who put their challenge off to the next year. */
  passed: string[];
}

type Kind = TitleScopeKey['kind'];
/** Earned challenges per seat and year (WORLD.md, title challenge cycle). */
const EARNED: Record<Kind, number> = { elite_four: 4, champion: 1, grand_champion: 2 };
/** Years before the same trainer challenges for the same seat again, and before a matchup returns. */
const CHALLENGER_GAP: Record<Kind, number> = { elite_four: 3, champion: 2, grand_champion: 2 };
const MATCHUP_GAP: Record<Kind, number> = { elite_four: 5, champion: 3, grand_champion: 3 };
/** 14 of the 44 region-years in the 2032-35 season files have no Champion challenge. */
const NO_CHAMPION_CHALLENGE = 0.32;
/** How often a top challenger waits a year. */
const PASS_CHANCE = 0.25;
const ALTERNATIVES = 10;
/** Without a recent conference win, a challenger needs at least this world rank. */
const LOWEST_CHALLENGER_RANK = 150;
/** A conference win qualifies its winner for a year, usually used in the first months. */
const QUALIFIED_MONTHS = 12;
const SOON_AFTER_WIN = 3;
const SOON_WEIGHT = 3;

interface Bout {
  year: number;
  scope: string;
  holderId: number;
  challengerId: number;
}

interface Draft {
  state: TourState;
  rows: SeatRows;
  participation: readonly TourParticipation[];
  recentWinners: boolean;
  /** Title changes with their months: saved, then drafted. */
  changes: SeatChange[];
  bouts: Bout[];
  /** `trainer:year:month` of every tour. */
  busy: Set<string>;
  /** `scope:trainer:year` of challengers who waited. */
  waited: Set<string>;
  regionIds: number[];
  known: KnownTours;
}

/** A title in one year. */
interface SeatYear {
  scope: TitleScopeKey;
  year: number;
}

const GRAND: TitleScopeKey = { kind: 'grand_champion', region_id: null };
const busyKey = (id: number, year: number, month: number): string => [id, year, month].join(':');
const waitKey = ({ scope, year }: SeatYear, id: number): string => [scopeKey(scope), id, year].join(':');

function record(draft: Draft, { scope, year }: SeatYear, month: number, pair: [number, number]): void {
  draft.bouts.push({ year, scope: scopeKey(scope), holderId: pair[0], challengerId: pair[1] });
  for (const id of pair) draft.busy.add(busyKey(id, year, month));
}

function readDraft(state: TourState, participation: readonly TourParticipation[], recentWinners: boolean): Draft {
  const draft: Draft = {
    state,
    rows: seatRowsOf(state),
    participation,
    recentWinners,
    changes: savedChanges(state),
    bouts: [],
    busy: new Set(),
    waited: new Set(),
    regionIds: state.title.regions.map((region) => region.id),
    known: knownTours(state),
  };
  for (const tour of state.tours) {
    const [year, month] = [Number(tour.starts_on.slice(0, 4)), Number(tour.starts_on.slice(5, 7))];
    const endMonth = Number((tour.ends_on ?? tour.starts_on).slice(5, 7));
    const scope = state.title.scopes.find((entry) => entry.id === tour.contested_scope_id);
    const pair: [number, number] = [tour.trainer_a_id, tour.trainer_b_id];
    if (scope) record(draft, { scope, year }, month, pair);
    for (const id of pair) for (const at of [month, endMonth]) draft.busy.add(busyKey(id, year, at));
  }
  const saved = (tour: KnownTour): boolean =>
    draft.bouts.some(
      ({ year, scope, holderId, challengerId }) =>
        year === tour.year && scope === scopeKey(tour.scope) && holderId === tour.winnerId && challengerId === tour.loserId,
    );
  draft.known.tours = draft.known.tours.filter((tour) => !tour.defence || !saved(tour));
  for (const tour of draft.known.tours) {
    // Changes are recorded once drafted; their months are taken from the start.
    if (tour.defence) record(draft, tour, tour.month, [tour.winnerId, tour.loserId]);
    else for (const id of [tour.winnerId, tour.loserId]) draft.busy.add(busyKey(id, tour.year, tour.month));
  }
  return draft;
}

/** The author's own record of a title change. */
function knownChange(draft: Draft, { scope, year }: SeatYear, winnerId: number | null): KnownTour | undefined {
  return draft.known.tours.find(
    (tour) => !tour.defence && tour.year === year && tour.winnerId === winnerId && scopeKey(tour.scope) === scopeKey(scope),
  );
}
const knownReason = (tour: KnownTour): string => `“${tour.name}” in your Greatest Matches notes`;

/** The trainer's wins of the region's conferences this year and last; last year's months count back from 0. */
function recentWins(draft: Draft, scope: TitleScopeKey, id: number, year: number): number[] {
  return draft.participation
    .filter((row) => row.winner === 1 && row.trainer_id === id && row.region_id === scope.region_id)
    .map((row) => (Number(row.on_date.slice(0, 4)) - year) * QUALIFIED_MONTHS + Number(row.on_date.slice(5, 7)))
    .filter((month) => month > -QUALIFIED_MONTHS && month <= QUALIFIED_MONTHS);
}

/** Months since the latest conference win that still qualifies the trainer; null without one. */
function sinceWin(wins: readonly number[], month: number): number | null {
  const since = wins.map((win) => month - win).filter((months) => months > 0 && months <= QUALIFIED_MONTHS);
  return since.length ? Math.min(...since) : null;
}

function monthRules(draft: Draft, year: number): MonthRules {
  return {
    year,
    weights: tourMonthWeights(year, draft.state.title.gameDate),
    known: ({ winner, scope }) => knownChange(draft, { scope, year }, winner.trainer_id)?.month,
    untoured: ({ winner, scope }) => draft.known.isUntoured(winner.trainer_id, scope, year),
    grand: draft.changes.filter((change) => change.year === year && change.scope.kind === 'grand_champion'),
    cost: ({ winner, loser, scope }, month) => {
      const clashes = [winner, loser].filter((row) => row && draft.busy.has(busyKey(row.trainer_id ?? 0, year, month)));
      const wins = scope.kind === 'elite_four' ? recentWins(draft, scope, winner.trainer_id ?? 0, year) : [];
      return clashes.length + Number(wins.length > 0 && sinceWin(wins, month) === null);
    },
  };
}

function peopleIn(draft: Draft, scope: TitleScopeKey, year: number): number[] {
  const held = draft.rows(scope).filter((row) => row.trainer_id !== null && heldDuring(row, year));
  return [...new Set(held.map((row) => row.trainer_id ?? 0))];
}

/** Grand tours have no home region; the season-file import also draws one. */
function hostOf(draft: Draft, scope: TitleScopeKey, year: number, random: () => number): number {
  if (scope.region_id !== null) return scope.region_id;
  const hosts = draft.state.title.regions.filter((region) => recognizedFrom(region.name) <= year);
  return hosts[Math.floor(random() * hosts.length)].id;
}

function changeCheck(draft: Draft, change: OrderedChange, previous: readonly BatchPerson[]): string | null {
  if (!change.loser) {
    const names = previous.map((holder) => holder.name).join(' or ') || 'Its holder';
    return `Seat looks empty: ${names} left it without losing it. Tick only if there was a tour`;
  }
  const others = change.possibleLosers.filter((row) => row !== change.loser);
  if (!others.length) return null;
  const names = others.map((row) => person(draft.state.title, row.trainer_id ?? 0).name);
  return `Could also have beaten ${[...new Set(names)].join(' or ')}`;
}

/** Reigns ending this year: by promotion if there were any, else all of them. */
function leftUnbeaten(draft: Draft, scope: TitleScopeKey, year: number): ReignDraft[] {
  const above = titleAbove(scope);
  const ending = draft.rows(scope).filter((row) => endYear(row) === year);
  const promoted = ending.filter((row) => above !== null && movedUp(row, draft.rows(above), year));
  return promoted.length ? promoted : ending;
}

/** Records a year's changes and returns the ones without a saved tour. */
function draftChanges(draft: Draft, changes: readonly OrderedChange[], year: number, random: () => number): DraftTour[] {
  const { title } = draft.state;
  return changes.flatMap((change) => {
    const { scope, winner, loser, swap } = change;
    const winnerId = winner.trainer_id ?? 0;
    const loserId = loser?.trainer_id ?? null;
    const key = scopeKey(scope);
    const month = Math.floor(change.month);
    const saved = draft.changes.some(
      (other) => other.year === year && other.winnerId === winnerId && scopeKey(other.scope) === key && Math.floor(other.month) === month,
    );
    if (swap || saved) return [];
    draft.changes.push({ year, month, scope, winnerId, loserId });
    if (loserId !== null) record(draft, { scope, year }, month, [loserId, winnerId]);
    const options = (loserId === null ? leftUnbeaten(draft, scope, year) : change.possibleLosers).map((row) => row.trainer_id ?? 0);
    const holderOptions = [...new Set(options)].filter((id) => id !== winnerId).map((id) => person(title, id));
    const known = knownChange(draft, { scope, year }, winnerId);
    const reason = known ? knownReason(known) : 'Took the seat this year in the reign history';
    return [
      {
        kind: 'change' as const,
        scope,
        label: scopeLabel(title, scope),
        holder: loserId === null ? null : person(title, loserId),
        holderOptions,
        challenger: { ...challengerChoice(draft.state, draft.participation, winnerId, year), reason },
        alternatives: [],
        month,
        host_region_id: known?.hostRegionId ?? hostOf(draft, scope, year, random),
        include: loserId !== null,
        check: changeCheck(draft, change, holderOptions),
      },
    ];
  });
}

/** Whether the trainer, or this pairing, had the same kind of tour too recently (either side). */
function tooSoon(draft: Draft, { scope, year }: SeatYear, challengerId: number, holderId?: number): boolean {
  const key = scopeKey(scope);
  const gap = (holderId === undefined ? CHALLENGER_GAP : MATCHUP_GAP)[scope.kind];
  return draft.bouts.some((bout) => {
    if (bout.scope !== key || Math.abs(bout.year - year) >= gap) return false;
    if (holderId === undefined) return bout.challengerId === challengerId;
    const pair = [bout.holderId, bout.challengerId];
    return pair.includes(challengerId) && pair.includes(holderId);
  });
}

/** Challengers for a seat, best first, with the reason each fits. */
function rankedChallengers(draft: Draft, scope: TitleScopeKey, year: number): BatchChoice[] {
  const { state, participation } = draft;
  if (scope.kind === 'elite_four') return seatSuggestions(state, scope, year, participation);
  const seats: TitleScopeKey[] =
    scope.kind === 'champion'
      ? [{ kind: 'elite_four', region_id: scope.region_id }]
      : state.title.regions
          .filter((region) => recognizedFrom(region.name) <= year)
          .map((region) => ({ kind: 'champion', region_id: region.id }));
  return [...new Set(seats.flatMap((seat) => peopleIn(draft, seat, year)))]
    .map((id) => challengerChoice(state, participation, id, year))
    .sort((a, b) => a.rank - b.rank);
}

/** Months in which the challenger can take part: seated where they must be, and nowhere they must not. */
function challengerFits(draft: Draft, { scope, year }: SeatYear, id: number, month: number): boolean {
  if (draft.busy.has(busyKey(id, year, month))) return false;
  const holds = (title: TitleScopeKey): boolean => holdsIn(draft, title, id, { year, month });
  if (scope.kind === 'grand_champion') return draft.regionIds.some((region) => holds({ kind: 'champion', region_id: region }));
  const elite = holds({ kind: 'elite_four', region_id: scope.region_id });
  if (scope.kind === 'champion') return elite;
  const wins = recentWins(draft, scope, id, year);
  if (elite || (wins.length > 0 && sinceWin(wins, month) === null)) return false;
  return !holds(GRAND) && !draft.regionIds.some((region) => holds({ kind: 'champion', region_id: region }));
}

/** Whether the trainer won the seat too recently to be challenged for it already. */
function settlingIn(draft: Draft, { scope, year }: SeatYear, id: number, month: number): boolean {
  return draft.changes.some((change) => {
    const since = (year - change.year) * 12 + month - Math.floor(change.month);
    return change.winnerId === id && scopeKey(change.scope) === scopeKey(scope) && since >= 0 && since < USUAL_STAY;
  });
}

/** A holder and month for the challenger, sharing defences out from the lowest-ranked holder up. */
function placeDefence(
  draft: Draft,
  seat: SeatYear,
  challenger: BatchChoice,
  random: () => number,
): { holderId: number; month: number } | null {
  const { scope, year } = seat;
  const key = scopeKey(scope);
  const load = (id: number): number =>
    draft.bouts.filter((bout) => bout.year === year && bout.scope === key && bout.holderId === id).length;
  const holders = peopleIn(draft, scope, year)
    .filter((id) => id !== challenger.id && !tooSoon(draft, seat, challenger.id, id))
    .map((id) => ({ id, load: load(id), rank: challengerChoice(draft.state, draft.participation, id, year).rank }))
    .sort((a, b) => a.load - b.load || b.rank - a.rank);
  const wins = scope.kind === 'elite_four' ? recentWins(draft, scope, challenger.id, year) : [];
  const weights = [...tourMonthWeights(year, draft.state.title.gameDate)]
    .filter(([month]) => challengerFits(draft, seat, challenger.id, month))
    .map(([month, weight]): [number, number] => {
      const since = sinceWin(wins, month);
      return [month, since !== null && since <= SOON_AFTER_WIN ? weight * SOON_WEIGHT : weight];
    });
  const known = (id: number): boolean =>
    draft
      .rows(scope)
      .filter((row) => row.trainer_id === id)
      .every((row) => !seatSpan(draft, scope, row, year)?.unknown);
  for (const { id } of holders.filter((holder) => known(holder.id))) {
    const months = weights.filter(
      ([month]) =>
        !draft.busy.has(busyKey(id, year, month)) && !settlingIn(draft, seat, id, month) && holdsIn(draft, scope, id, { year, month }),
    );
    const month = drawMonth(new Map(months), random);
    if (month !== undefined) return { holderId: id, month };
  }
  return null;
}

/** Defences the author has written down. */
function knownDefences(draft: Draft, { scope, year }: SeatYear, random: () => number): DraftTour[] {
  const { state, participation } = draft;
  return draft.known.tours
    .filter((tour) => tour.defence && tour.year === year && scopeKey(tour.scope) === scopeKey(scope))
    .map((tour) => ({
      kind: 'defence',
      scope,
      label: scopeLabel(state.title, scope),
      holder: person(state.title, tour.winnerId),
      holderOptions: peopleIn(draft, scope, year).map((id) => person(state.title, id)),
      challenger: { ...challengerChoice(state, participation, tour.loserId, year), reason: knownReason(tour) },
      alternatives: [],
      month: tour.month,
      host_region_id: tour.hostRegionId ?? hostOf(draft, scope, year, random),
      include: true,
      check: null,
    }));
}

/** Fills the seat's open challenges for the year. Returns the tours and who waited a year. */
function draftDefences(draft: Draft, seat: SeatYear, random: () => number): { tours: DraftTour[]; passed: string[] } {
  const { scope, year } = seat;
  const { state } = draft;
  const key = scopeKey(scope);
  const taken = draft.bouts.filter((bout) => bout.year === year && bout.scope === key).length;
  const open = EARNED[scope.kind] - taken;
  if (open <= 0 || (scope.kind === 'champion' && random() < NO_CHAMPION_CHALLENGE)) return { tours: [], passed: [] };
  const moved = new Set(
    draft.changes
      .filter((change) => change.year === year && change.scope.region_id === scope.region_id)
      .flatMap((change) => [change.winnerId, change.loserId]),
  );
  const elsewhere = new Set(
    scope.kind === 'elite_four'
      ? draft.bouts.filter((bout) => bout.year === year && bout.scope.startsWith('elite_four')).map((bout) => bout.challengerId)
      : [],
  );
  const offered = rankedChallengers(draft, scope, year).filter((choice) => !draft.known.isAway(choice.id, year));
  const waited = (choice: BatchChoice): boolean => draft.waited.has(waitKey({ scope, year: year - 1 }, choice.id));
  const qualified = new Set(
    scope.kind === 'elite_four'
      ? offered.filter((choice) => recentWins(draft, scope, choice.id, year).length > 0).map((choice) => choice.id)
      : [],
  );
  const suits = (choice: BatchChoice): boolean => {
    if (scope.kind !== 'elite_four') return true;
    if (qualified.has(choice.id)) return draft.recentWinners;
    return choice.standing === 'available' && choice.rank <= LOWEST_CHALLENGER_RANK;
  };
  // Waiting challengers first, then recent winners, then by rank; holders of another title last.
  const order = (choice: BatchChoice): number => {
    if (waited(choice)) return 0;
    if (choice.standing === 'seated') return scope.kind === 'elite_four' ? 3 : 1;
    return qualified.has(choice.id) ? 1 : 2;
  };
  const eligible = offered
    .filter((choice) => suits(choice) && !moved.has(choice.id) && !elsewhere.has(choice.id) && !tooSoon(draft, seat, choice.id))
    .sort((a, b) => order(a) - order(b) || a.rank - b.rank);
  const tours: DraftTour[] = [];
  const passed: BatchChoice[] = [];
  const place = (choice: BatchChoice): void => {
    const slot = placeDefence(draft, seat, choice, random);
    if (!slot) return;
    record(draft, seat, slot.month, [slot.holderId, choice.id]);
    tours.push({
      kind: 'defence',
      scope,
      label: scopeLabel(state.title, scope),
      holder: person(state.title, slot.holderId),
      holderOptions: peopleIn(draft, scope, year).map((id) => person(state.title, id)),
      challenger: { ...choice, reason: waited(choice) ? `${choice.reason} · waited since ${String(year - 1)}` : choice.reason },
      alternatives: offered.filter((other) => other.id !== choice.id).slice(0, ALTERNATIVES),
      month: slot.month,
      host_region_id: hostOf(draft, scope, year, random),
      include: true,
      check: null,
    });
  };
  for (const choice of eligible) {
    if (tours.length >= open) break;
    if (!waited(choice) && random() < PASS_CHANCE) passed.push(choice);
    else place(choice);
  }
  // Too few challengers to go round: those who would have waited go after all.
  const recalled = passed.filter((choice) => {
    const before = tours.length;
    if (before < open) place(choice);
    return tours.length > before;
  });
  const waiting = passed.filter((choice) => !recalled.includes(choice));
  for (const choice of waiting) draft.waited.add(waitKey(seat, choice.id));
  return { tours, passed: waiting.map((choice) => choice.name) };
}

function draftYear(draft: Draft, year: number): DraftGroup[] {
  const { state } = draft;
  const randomFor = (part: string): (() => number) => seededRandom(`tour-years:${String(year)}:${part}`);
  const regions = state.title.regions.filter((region) => recognizedFrom(region.name) <= year);
  const months = [...tourMonthWeights(year, state.title.gameDate).keys()];
  const group = (regionId: number | null): DraftGroup => ({ year, region_id: regionId, months, tours: [], saved: 0, passed: [] });
  const groups = new Map<number | null, DraftGroup>([null, ...regions.map((region) => region.id)].map((id) => [id, group(id)]));
  const add = (id: number | null, tours: readonly DraftTour[], passed: readonly string[] = []): void => {
    groups.get(id)?.tours.push(...tours);
    groups.get(id)?.passed.push(...passed);
  };
  const grandRandom = randomFor('grand');
  const grand = orderGrandChanges(draft.rows, draft.regionIds, monthRules(draft, year), grandRandom);
  add(null, draftChanges(draft, grand, year, grandRandom));
  for (const { id } of regions) {
    const random = randomFor(`changes:${String(id)}`);
    add(id, draftChanges(draft, orderRegionChanges(draft.rows, id, monthRules(draft, year), random), year, random));
  }
  const scopes: TitleScopeKey[] = [
    GRAND,
    ...regions.map((region): TitleScopeKey => ({ kind: 'champion', region_id: region.id })),
    ...regions.map((region): TitleScopeKey => ({ kind: 'elite_four', region_id: region.id })),
  ];
  for (const scope of scopes) {
    const random = randomFor(`defences:${scopeKey(scope)}`);
    const { tours, passed } = draftDefences(draft, { scope, year }, random);
    add(scope.region_id, [...tours, ...knownDefences(draft, { scope, year }, random)], passed);
  }
  for (const entry of groups.values()) {
    entry.tours.sort((a, b) => a.month - b.month);
    entry.saved = savedInYear(state, scopes.filter((scope) => scope.region_id === entry.region_id), year, null).length;
  }
  const established = ({ region_id }: DraftGroup): boolean =>
    scopes.some((scope) => scope.region_id === region_id && peopleIn(draft, scope, year).length > 0);
  return [...groups.values()].filter(established);
}

export function draftYears(
  state: TourState,
  participation: readonly TourParticipation[],
  input: { from: number; to: number; recentWinners: boolean },
): DraftGroup[] {
  const draft = readDraft(state, participation, input.recentWinners);
  const years = Array.from({ length: input.to - input.from + 1 }, (_, index) => input.from + index);
  return years.flatMap((year) => draftYear(draft, year));
}

export function draftTourYears(selected: sqlite3.Database, value: unknown): Promise<DraftGroup[]> {
  const parsed = draftInput.safeParse(value);
  if (!parsed.success) throw new RequestError(400, `Provide up to ${String(MAX_YEARS)} years, first to last`);
  const { from, to, region_id: regionId, recent_winners: recentWinners } = parsed.data;
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, null);
    if (`${String(to)}-01-01` > state.title.gameDate) throw new RequestError(400, 'Those years run past the save date.');
    const participation = await readParticipation(database, state.title.gameDate);
    const groups = draftYears(state, participation, { from, to, recentWinners });
    return groups.filter((group) => regionId === undefined || group.region_id === regionId);
  });
}
