import { seededRandom } from '../../../generators/locationPopulationGenerator';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { isTitleDate, scopeKey, type ReignDraft } from '../title-history/title-history.validation';
import { regionName } from '../title-history/title-history.lookup';
import { reignPresence, reignYears } from '../title-history/title-history.years';
import type { SeasonTour } from './season-events';
import type { TourState } from './tour.repository';
import { droppedInto, dropsInAndStays, titleAbove } from './tour-seat-moves';
import { sourceRows } from './tour-title-change';
import type { TourMetadata, TourReignLink } from './tour.validation';

/** A trainer as the notes name them: by first name, surname or full name. */
export interface SeasonPerson {
  id: number;
  fname: string;
  lname: string;
  peak: number | null;
}

/** An author decision for one season line, keyed by "file:line". */
export interface LineDecision {
  /** Import although the reign history disagrees with the file's winner. */
  confirmed?: boolean;
  /** For a Grand title change: false leaves the old Grand Champion without a regional seat. */
  championSwap?: boolean;
  /** Region hosting the tour instead of the one in the notes. */
  host?: string;
}

export interface SeasonDecisions {
  /** "Region:Name" → trainer id, settling names the rules below cannot. */
  names: Readonly<Record<string, number>>;
  lines: Readonly<Record<string, LineDecision>>;
}

/** An existing reign row the title change must extend, so no duplicate row is created. */
export interface ReignAttachment {
  scope: TitleScopeKey;
  row: ReignDraft;
  role: TourReignLink['role'];
}

export interface PlannedTour {
  source: SeasonTour;
  holderId: number;
  challengerId: number;
  hostRegionId: number;
  /** Null for a friendly. */
  scope: TitleScopeKey | null;
  winnerId: number;
  strength: TourMetadata['relative_strength'];
  favoredId: number | null;
  attachments: ReignAttachment[];
  /** The regional Champion seat a Grand title change involves. */
  championRegionId: number | null;
  championSwap: boolean;
  notes: string[];
}

export interface SkippedTour {
  source: SeasonTour;
  reason: string;
}

export interface SeasonPlan {
  planned: PlannedTour[];
  skipped: SkippedTour[];
}

interface PlanContext {
  state: TourState;
  tours: readonly SeasonTour[];
  people: readonly SeasonPerson[];
  byId: Map<number, SeasonPerson>;
  decisions: SeasonDecisions;
  /** Seats won earlier in this run with no row in the history yet, keyed by scope. */
  runHolders: Map<string, Set<number>>;
  /** Reigns this run already starts or ends, as `role:key`. */
  usedRows: Set<string>;
}

/** A season tour the plan cannot import, with the reason shown to the author. */
class SkipTour extends Error {}

const SWEEP_CLEAR_MARGIN = 5;
const SWEEP_SLIGHT_MARGIN = 3;
/** A runner-up this close in peak rating is mentioned in the review. */
const CLOSE_PEAK = 100;

/** Strength from the real result: only sweeps show a favourite, by total battle margin. */
export function strengthFromResult(
  series: SeasonTour['series'],
): Pick<PlannedTour, 'strength'> & { favorite: 'a' | 'b' | null } {
  const aSeries = series.filter((entry) => entry.wins_a > entry.wins_b).length;
  const sweep = aSeries === 0 || aSeries === series.length;
  const margin = Math.abs(series.reduce((total, entry) => total + entry.wins_a - entry.wins_b, 0));
  if (!sweep || margin < SWEEP_SLIGHT_MARGIN) return { strength: 'even', favorite: null };
  const favorite = aSeries ? 'a' : 'b';
  return { strength: margin >= SWEEP_CLEAR_MARGIN ? 'clear' : 'slight', favorite };
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const answersTo = (person: SeasonPerson | undefined, name: string): boolean =>
  person !== undefined &&
  (same(person.fname, name) || same(person.lname, name) || same(`${person.fname} ${person.lname}`, name));
export const tourMonth = (tour: SeasonTour): string =>
  `${String(tour.year)}-${String(tour.month).padStart(2, '0')}`;
const midMonth = (tour: SeasonTour): string => `${tourMonth(tour)}-15`;
const startsInYear = (row: ReignDraft, year: number): boolean =>
  reignYears(row).starts_year === year || row.starts_on.startsWith(`${String(year)}-`);
const endsInYear = (row: ReignDraft, year: number): boolean =>
  reignYears(row).ends_year === year || (row.ends_on ?? '').startsWith(`${String(year)}-`);
const uniqueTrainers = (rows: readonly ReignDraft[]): number[] => [
  ...new Set(rows.flatMap((row) => (row.trainer_id === null ? [] : [row.trainer_id]))),
];

function namedRows(context: PlanContext, scope: TitleScopeKey, name: string): ReignDraft[] {
  return sourceRows(context.state, scope).filter((row) =>
    answersTo(row.trainer_id === null ? undefined : context.byId.get(row.trainer_id), name),
  );
}

const override = (context: PlanContext, tour: SeasonTour, name: string): number | undefined =>
  context.decisions.names[`${tour.region}:${name}`];
const lineKey = (tour: SeasonTour): string => `${tour.file}:${String(tour.line)}`;
const decisionFor = (context: PlanContext, tour: SeasonTour): LineDecision =>
  context.decisions.lines[lineKey(tour)] ?? {};

function resolveHolder(context: PlanContext, tour: SeasonTour, scope: TitleScopeKey): number {
  const fixed = override(context, tour, tour.holder);
  if (fixed !== undefined) return fixed;
  const date = midMonth(tour);
  const ids = uniqueTrainers(
    namedRows(context, scope, tour.holder).filter((row) => reignPresence(row, date) !== null),
  );
  if (ids.length === 1) return ids[0];
  const won = [...(context.runHolders.get(scopeKey(scope)) ?? [])].filter((id) =>
    answersTo(context.byId.get(id), tour.holder),
  );
  if (!ids.length && won.length === 1) return won[0];
  throw new SkipTour(
    ids.length
      ? `Holder "${tour.holder}" matches ${String(ids.length)} seat holders (${ids.join(', ')})`
      : `No "${tour.holder}" holds this seat in ${String(tour.year)} in the reign history`,
  );
}

/**
 * The trainer who took this seat that year under that name; otherwise the highest-peak
 * trainer with that first name or surname, which matches all 17 hand-authored tours.
 */
function resolveChallenger(
  context: PlanContext,
  tour: SeasonTour,
  scope: TitleScopeKey | null,
): { id: number; note?: string } {
  const fixed = override(context, tour, tour.challenger);
  if (fixed !== undefined) return { id: fixed };
  const newHolders = scope
    ? uniqueTrainers(namedRows(context, scope, tour.challenger).filter((row) => startsInYear(row, tour.year)))
    : [];
  if (newHolders.length === 1) return { id: newHolders[0] };
  return byName(context, tour.challenger);
}

/** The highest-peak trainer answering to the name, noting a close runner-up. */
function byName(context: PlanContext, name: string): { id: number; note?: string } {
  const ranked = context.people
    .filter((person) => answersTo(person, name))
    .sort((a, b) => (b.peak ?? 0) - (a.peak ?? 0));
  const [best, next] = [ranked.at(0), ranked.at(1)];
  if (!best) throw new SkipTour(`No trainer "${name}" found; add a name override`);
  const close = next && (best.peak ?? 0) - (next.peak ?? 0) < CLOSE_PEAK;
  const label = (person: SeasonPerson): string => `${person.fname} ${person.lname} (#${String(person.id)})`;
  return close
    ? { id: best.id, note: `Picked ${label(best)} over ${label(next)}: close peak ratings` }
    : { id: best.id };
}

function hostRegion(context: PlanContext, tour: SeasonTour): { id: number; note?: string } {
  const regions = context.state.title.regions;
  const named = tour.kind === 'grand_champion' || tour.kind === null ? tour.host : tour.region;
  const label = decisionFor(context, tour).host ?? named;
  if (label === null) {
    const random = seededRandom(`grand-host:${tour.file}:${String(tour.line)}`);
    const pick = regions[Math.floor(random() * regions.length)];
    return { id: pick.id, note: `Host ${pick.name} picked at random (none in the file)` };
  }
  const region = regions.find((entry) => same(entry.name, label));
  if (!region) throw new SkipTour(`Unknown region "${label}"`);
  return { id: region.id };
}

function scopeOf(context: PlanContext, tour: SeasonTour): TitleScopeKey | null {
  if (tour.kind === null) return null;
  if (tour.kind === 'grand_champion') return { kind: tour.kind, region_id: null };
  const region = context.state.title.regions.find((entry) => same(entry.name, tour.region));
  if (!region) throw new SkipTour(`Unknown region "${tour.region}"`);
  return { kind: tour.kind, region_id: region.id };
}

/** Matched on the holder and the challenger's name, so a differently resolved name still dedupes. */
function savedTourId(context: PlanContext, holderId: number, tour: SeasonTour): number | undefined {
  return context.state.tours.find(
    (row) =>
      row.trainer_a_id === holderId &&
      row.starts_on.startsWith(tourMonth(tour)) &&
      answersTo(context.byId.get(row.trainer_b_id), tour.challenger),
  )?.id;
}

/**
 * Of a trainer's several reigns starting (or ending) in one seat in a year, the first still
 * undated one: tours are planned in date order. Seats gained by losing the title above are not won.
 */
function nextReign(
  context: PlanContext,
  scope: TitleScopeKey,
  role: ReignAttachment['role'],
  rows: readonly ReignDraft[],
): ReignDraft[] {
  if (rows.length < 2) return [...rows];
  const above = titleAbove(scope);
  const higher = above ? sourceRows(context.state, above) : [];
  const seat = sourceRows(context.state, scope);
  const open = rows.filter((row) => {
    if (context.usedRows.has(`${role}:${row.key}`)) return false;
    if (role === 'ending') return row.ends_on === null || !isTitleDate(row.ends_on);
    return !isTitleDate(row.starts_on) && !droppedInto(row, seat, higher, reignYears(row).starts_year ?? 0);
  });
  const lastYear = (row: ReignDraft): number => reignYears(row).ends_year ?? Infinity;
  return open.toSorted((a, b) => lastYear(a) - lastYear(b)).slice(0, 1);
}

/** The trainer's one reign in the seat at the tour, preferring the one that ends that year. */
function endingRow(
  context: PlanContext,
  tour: SeasonTour,
  scope: TitleScopeKey,
  trainerId: number,
): ReignDraft | null {
  const date = midMonth(tour);
  const above = titleAbove(scope);
  const higher = above ? sourceRows(context.state, above) : [];
  const seat = sourceRows(context.state, scope);
  const present = seat.filter(
    (row) =>
      row.trainer_id === trainerId &&
      reignPresence(row, date) !== null &&
      !dropsInAndStays(row, seat, higher, tour.year),
  );
  const ending = present.filter((row) => endsInYear(row, tour.year));
  const pool = ending.length ? nextReign(context, scope, 'ending', ending) : present;
  if (pool.length > 1) {
    throw new SkipTour(`Trainer #${String(trainerId)} has ${String(pool.length)} reigns that could end here`);
  }
  return pool[0] ?? null;
}

const holderWins = (tour: SeasonTour): boolean =>
  tour.series.filter((entry) => entry.wins_a > entry.wins_b).length === 2;

/** A defence is consistent with the challenger taking the seat that year if they win it later. */
function winsSeatLater(context: PlanContext, tour: SeasonTour): boolean {
  return context.tours.some(
    (later) =>
      later.year === tour.year &&
      later.month > tour.month &&
      later.region === tour.region &&
      later.kind === tour.kind &&
      same(later.challenger, tour.challenger) &&
      !holderWins(later),
  );
}

interface Participants {
  scope: TitleScopeKey | null;
  hostRegionId: number;
  holderId: number;
  challengerId: number;
  notes: string[];
}

interface TitleChangePlan {
  attachments: ReignAttachment[];
  championRegionId: number | null;
  notes: string[];
}

/** Rows for one seat changing hands: the outgoing holder's ending and the incoming reign. */
function seatChange(
  context: PlanContext,
  tour: SeasonTour,
  scope: TitleScopeKey,
  people: { outgoing: number; incoming: number | null },
): TitleChangePlan {
  const plan: TitleChangePlan = { attachments: [], championRegionId: null, notes: [] };
  const ending = endingRow(context, tour, scope, people.outgoing);
  if (ending) {
    plan.attachments.push({ scope, row: ending, role: 'ending' });
    context.usedRows.add(`ending:${ending.key}`);
  }
  if (people.incoming === null) return plan;
  const incoming = people.incoming;
  const rows = sourceRows(context.state, scope).filter((row) => row.trainer_id === incoming);
  const sameYear = rows.filter((row) => startsInYear(row, tour.year));
  // A year-only history may list a reign from its first full year; the dated tour wins.
  const nextYear = rows.filter((row) => startsInYear(row, tour.year + 1));
  const acquired = sameYear.length ? nextReign(context, scope, 'acquisition', sameYear) : nextYear;
  if (!sameYear.length && nextYear.length === 1) {
    plan.notes.push(`Extends the ${String(tour.year + 1)} ${scope.kind} reign back to this tour`);
  }
  if (acquired.length > 1) {
    throw new SkipTour(`Trainer #${String(incoming)} has ${String(acquired.length)} reigns starting in ${String(tour.year)} in one seat`);
  }
  if (acquired.length) {
    plan.attachments.push({ scope, row: acquired[0], role: 'acquisition' });
    context.usedRows.add(`acquisition:${acquired[0].key}`);
  } else plan.notes.push(`New ${scope.kind} reign for #${String(incoming)}: none in the history`);
  return plan;
}

/** The regional Champion seat the new Grand Champion holds at the tour. */
function championRegion(context: PlanContext, tour: SeasonTour, trainerId: number): number {
  const date = midMonth(tour);
  const regions = context.state.title.regions.filter((region) =>
    sourceRows(context.state, { kind: 'champion', region_id: region.id }).some(
      (row) => row.trainer_id === trainerId && reignPresence(row, date) !== null,
    ),
  );
  if (regions.length !== 1) {
    throw new SkipTour(`The challenger holds ${String(regions.length)} regional Champion seats at this Grand tour`);
  }
  return regions[0].id;
}

/** Throws when the reign history disagrees with a defence, unless the author confirmed it. */
function checkDefence(
  context: PlanContext,
  tour: SeasonTour,
  found: Participants,
  scope: TitleScopeKey,
): void {
  const tookSeat = sourceRows(context.state, scope).some(
    (row) => row.trainer_id === found.challengerId && startsInYear(row, tour.year),
  );
  if (tookSeat && !winsSeatLater(context, tour) && decisionFor(context, tour).confirmed !== true) {
    throw new SkipTour(`The file says the holder won, but the history has ${tour.challenger} taking this seat in ${String(tour.year)}`);
  }
}

/**
 * The existing rows a challenger win extends: the contested seat, the new Champion's E4 seat,
 * or the regional Champion seats a Grand title change swaps.
 */
function titleChange(
  context: PlanContext,
  tour: SeasonTour,
  found: Participants,
  scope: TitleScopeKey,
): TitleChangePlan {
  const { holderId, challengerId } = found;
  const plan = seatChange(context, tour, scope, { outgoing: holderId, incoming: challengerId });
  const add = (more: TitleChangePlan): void => {
    plan.attachments.push(...more.attachments);
    plan.notes.push(...more.notes);
  };
  if (tour.kind === 'champion') {
    const elite: TitleScopeKey = { kind: 'elite_four', region_id: scope.region_id };
    add(seatChange(context, tour, elite, { outgoing: challengerId, incoming: null }));
  }
  if (tour.kind === 'grand_champion') {
    plan.championRegionId = championRegion(context, tour, challengerId);
    const champion: TitleScopeKey = { kind: 'champion', region_id: plan.championRegionId };
    const swap = decisionFor(context, tour).championSwap !== false;
    add(seatChange(context, tour, champion, { outgoing: challengerId, incoming: swap ? holderId : null }));
  }
  return plan;
}

function participants(context: PlanContext, tour: SeasonTour): Participants {
  const scope = scopeOf(context, tour);
  const host = hostRegion(context, tour);
  const holderId = scope
    ? resolveHolder(context, tour, scope)
    : (override(context, tour, tour.holder) ?? byName(context, tour.holder).id);
  const saved = savedTourId(context, holderId, tour);
  if (saved !== undefined) throw new SkipTour(`Already saved as tour #${String(saved)}`);
  const challenger = resolveChallenger(context, tour, scope);
  if (holderId === challenger.id) throw new SkipTour('Holder and challenger resolve to the same trainer');
  const notes = [host.note, challenger.note].filter((note) => note !== undefined);
  return { scope, hostRegionId: host.id, holderId, challengerId: challenger.id, notes };
}

function planTour(context: PlanContext, tour: SeasonTour): PlannedTour {
  const found = participants(context, tour);
  const { strength, favorite } = strengthFromResult(tour.series);
  const byRole = { a: found.holderId, b: found.challengerId };
  return planFound(context, tour, found, {
    holderWon: holderWins(tour),
    strength,
    favoredId: favorite === null ? null : byRole[favorite],
  });
}

interface Outcome {
  holderWon: boolean;
  strength: TourMetadata['relative_strength'];
  favoredId: number | null;
}

function planFound(context: PlanContext, tour: SeasonTour, found: Participants, outcome: Outcome): PlannedTour {
  const { holderWon } = outcome;
  const { scope } = found;
  if (scope && holderWon) checkDefence(context, tour, found, scope);
  const change =
    scope && !holderWon
      ? titleChange(context, tour, found, scope)
      : { attachments: [], championRegionId: null, notes: [] };
  const decision = decisionFor(context, tour);
  return {
    source: tour,
    holderId: found.holderId,
    challengerId: found.challengerId,
    hostRegionId: found.hostRegionId,
    scope: found.scope,
    winnerId: holderWon ? found.holderId : found.challengerId,
    strength: outcome.strength,
    favoredId: outcome.favoredId,
    attachments: change.attachments,
    championRegionId: change.championRegionId,
    championSwap: decision.championSwap !== false,
    notes: [
      ...found.notes,
      ...change.notes,
      ...(tour.days && !tour.dayResults ? ['Recorded stadiums; daily results generated (days do not fit)'] : []),
    ],
  };
}

/** A title change with no acquisition row in the history makes a seat later tours must see. */
function rememberNewHolder(context: PlanContext, planned: PlannedTour): void {
  const { scope } = planned;
  if (!scope || planned.winnerId !== planned.challengerId) return;
  const attached = planned.attachments.some(
    (entry) => entry.role === 'acquisition' && scopeKey(entry.scope) === scopeKey(scope),
  );
  if (attached) return;
  const key = scopeKey(scope);
  context.runHolders.set(key, new Set([...(context.runHolders.get(key) ?? []), planned.challengerId]));
}

const byDate = (a: SeasonTour, b: SeasonTour): number =>
  a.year - b.year || a.month - b.month || a.file.localeCompare(b.file) || a.line - b.line;

/** Resolves season-file tours against the save, oldest first. */
export function planSeasonTours(
  state: TourState,
  people: readonly SeasonPerson[],
  tours: readonly SeasonTour[],
  decisions: SeasonDecisions,
): SeasonPlan {
  const context: PlanContext = {
    state,
    tours,
    people,
    byId: new Map(people.map((person) => [person.id, person])),
    decisions,
    runHolders: new Map(),
    usedRows: new Set(),
  };
  const plan: SeasonPlan = { planned: [], skipped: [] };
  for (const tour of [...tours].sort(byDate)) {
    try {
      const planned = planTour(context, tour);
      plan.planned.push(planned);
      rememberNewHolder(context, planned);
    } catch (error) {
      if (!(error instanceof SkipTour)) throw error;
      plan.skipped.push({ source: tour, reason: error.message });
    }
  }
  return plan;
}

/** One tour the author lined up in the batch screen: who, which seat, when and who won. */
export interface BatchTourEntry {
  year: number;
  month: number;
  scope: TitleScopeKey;
  holderId: number;
  challengerId: number;
  winnerId: number;
  hostRegionId: number;
  strength: TourMetadata['relative_strength'];
  favoredId: number | null;
  /** Grand only: false leaves the former Grand Champion without a regional seat. */
  championSwap?: boolean;
}

/** Names the entry's source. Seeds use it, so tours in different regions get different days. */
const batchFile = ({ year, scope }: BatchTourEntry): string =>
  `batch-${String(year)}-${scope.region_id === null ? 'grand' : String(scope.region_id)}`;

/** Plans batch tours in date order with the season-file rules, from trainer ids instead of names. */
export function planBatchTours(
  state: TourState,
  people: readonly SeasonPerson[],
  entries: readonly BatchTourEntry[],
): SeasonPlan {
  const byId = new Map(people.map((person) => [person.id, person]));
  const fullName = (id: number): string => {
    const person = byId.get(id);
    return person ? `${person.fname} ${person.lname}` : `#${String(id)}`;
  };
  const tours: SeasonTour[] = entries.map((entry, index) => ({
    file: batchFile(entry),
    line: index + 1,
    text: `${fullName(entry.holderId)} vs ${fullName(entry.challengerId)}, ${regionName(state.title, entry.scope.region_id)} ${entry.scope.kind}`,
    year: entry.year,
    month: entry.month,
    region: entry.scope.kind === 'grand_champion' ? 'Grand' : regionName(state.title, entry.scope.region_id),
    holder: fullName(entry.holderId),
    challenger: fullName(entry.challengerId),
    kind: entry.scope.kind,
    host: null,
    series: [],
    nickname: null,
    days: null,
    dayResults: false,
    part: null,
  }));
  const lines = Object.fromEntries(
    entries.map((entry, index) => [`${batchFile(entry)}:${String(index + 1)}`, { championSwap: entry.championSwap }]),
  );
  const context: PlanContext = { state, tours, people, byId, decisions: { names: {}, lines }, runHolders: new Map(), usedRows: new Set() };
  const plan: SeasonPlan = { planned: [], skipped: [] };
  for (const tour of [...tours].sort(byDate)) {
    const entry = entries[tour.line - 1];
    try {
      const found = {
        scope: entry.scope,
        hostRegionId: entry.hostRegionId,
        holderId: entry.holderId,
        challengerId: entry.challengerId,
        notes: [],
      };
      const outcome = { holderWon: entry.winnerId === entry.holderId, strength: entry.strength, favoredId: entry.favoredId };
      const planned = planFound(context, tour, found, outcome);
      plan.planned.push(planned);
      rememberNewHolder(context, planned);
    } catch (error) {
      if (!(error instanceof SkipTour)) throw error;
      plan.skipped.push({ source: tour, reason: error.message });
    }
  }
  return plan;
}
