import { shuffleInPlace } from '../../../generators/tours/tourRandom';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { isTitleDate, titleCapacity, type ReignDraft } from '../title-history/title-history.validation';
import { drawMonth } from './tour-calendar';
import { droppedInto, movedUp } from './tour-seat-moves';
import { endYear, monthOf, startYear, type SeatChange, type SeatRows } from './tour-seat-timeline';

// Puts one region's title changes of a year in an order that fits: four Elite Four seats, one
// Champion, and nobody losing a seat before winning it. The history only says who and which year.

const LAST_MONTH = 12;
/** Orders tried before settling for the best found; a normal year needs far fewer. */
const MAX_STEPS = 20_000;
const MONTH_DRAWS = 60;
/** Months a new holder usually has before their first challenge; no saved 2031-36 one came the next month. */
export const USUAL_STAY = 3;
/** An empty Grand title is decided among the Champions within about two months (WORLD.md). */
const GRAND_SUCCESSION = 2;

export interface OrderedChange {
  scope: TitleScopeKey;
  winner: ReignDraft;
  /** Who lost the seat; null when it was empty. */
  loser: ReignDraft | null;
  /** Everyone who could have lost it in some order that fits. */
  possibleLosers: ReignDraft[];
  /** The Champion who left the seat empty for the Grand title. */
  left?: ReignDraft;
  /** A beaten Grand Champion taking the seat: not a tour of its own. */
  swap: boolean;
  month: number;
}

type Step = Omit<OrderedChange, 'possibleLosers' | 'month'>;

interface Region {
  elite: TitleScopeKey;
  champion: TitleScopeKey;
  eliteRows: readonly ReignDraft[];
  championRows: readonly ReignDraft[];
  grandRows: readonly ReignDraft[];
  year: number;
  untoured: MonthRules['untoured'];
}

interface Position {
  elite: ReignDraft[];
  champion: ReignDraft | null;
  steps: Step[];
}

const exact = (date: string | null): string | null => (date !== null && isTitleDate(date) ? date : null);
const byStart = (a: ReignDraft, b: ReignDraft): number =>
  (startYear(a) ?? 0) - (startYear(b) ?? 0) || (endYear(a) ?? Infinity) - (endYear(b) ?? Infinity);
const founding = (rows: readonly ReignDraft[]): number => Math.min(...rows.map((row) => startYear(row) ?? Infinity));
const heldBefore = (row: ReignDraft, year: number): boolean =>
  (startYear(row) ?? Infinity) < year && (endYear(row) ?? Infinity) >= year;

/** Reigns starting this year, in order. A seat's first year is its founding, not a change. */
function starting(rows: readonly ReignDraft[], year: number): ReignDraft[] {
  return founding(rows) === year ? [] : rows.filter((row) => startYear(row) === year).sort(byStart);
}

/** Changes must follow each other in date order wherever the history has exact dates. */
function inDateOrder(steps: readonly Step[], next: Step): boolean {
  const date = exact(next.winner.starts_on);
  const last = steps.map((step) => exact(step.winner.starts_on)).findLast((entry) => entry !== null);
  return date === null || last === undefined || last <= date;
}

const sameDay = (winner: ReignDraft, loser: ReignDraft): boolean => exact(winner.starts_on) === exact(loser.ends_on);

/** The next Champion, once they hold the Elite Four seat they are promoted from. */
function championMove(region: Region, at: Position, next: ReignDraft): Position | null {
  const { championRows, eliteRows, grandRows, year } = region;
  const ownSeats = eliteRows.filter((row) => row.trainer_id === next.trainer_id && movedUp(row, championRows, year));
  const seat = at.elite.find((row) => ownSeats.includes(row));
  if (ownSeats.length && !seat) return null;
  const current = at.champion;
  const leaves = current !== null && endYear(current) === year;
  if (current && !leaves) return null;
  const swap = droppedInto(next, championRows, grandRows, year);
  const given = region.untoured({ winner: next, scope: region.champion });
  const beaten = current && !swap && !given && !movedUp(current, grandRows, year) ? current : null;
  const left = current && !swap && movedUp(current, grandRows, year) ? current : undefined;
  const used = new Set(at.steps.map((step) => step.winner));
  const dropped = eliteRows
    .filter((row) => row.trainer_id === current?.trainer_id && !at.elite.includes(row) && !used.has(row))
    .sort(byStart)
    .find((row) => droppedInto(row, eliteRows, championRows, year));
  const elite = at.elite.filter((row) => row !== seat);
  return {
    elite: dropped ? [...elite, dropped] : elite,
    champion: next,
    steps: [...at.steps, { scope: region.champion, winner: next, loser: beaten, left, swap }],
  };
}

/** Every way the trainer can take an Elite Four seat now: from someone leaving it, or an empty one. */
function eliteMoves(region: Region, at: Position, winner: ReignDraft): Position[] {
  const { championRows, year } = region;
  const id = winner.trainer_id;
  if (at.champion?.trainer_id === id || at.elite.some((row) => row.trainer_id === id)) return [];
  const given = region.untoured({ winner, scope: region.elite });
  const replaced: (ReignDraft | null)[] = at.elite.filter(
    (row) => endYear(row) === year && !movedUp(row, championRows, year) && sameDay(winner, row),
  );
  if (at.elite.length < titleCapacity('elite_four')) replaced.push(null);
  return replaced.map((previous) => ({
    elite: [...at.elite.filter((row) => row !== previous), winner],
    champion: at.champion,
    steps: [...at.steps, { scope: region.elite, winner, loser: given ? null : previous, swap: false }],
  }));
}

/** Seats filled or left without a tour; fewer is a better reading of the history. */
function looseEnds(region: Region, at: Position): number {
  const left = at.elite.filter((row) => endYear(row) === region.year).length;
  return left + at.steps.filter((step) => step.loser === null && !step.swap).length;
}

/** Every best order of the year's changes, trying the possibilities in seeded order. */
function bestOrders(region: Region, random: () => number): Step[][] {
  const { eliteRows, championRows, year } = region;
  const champions = starting(championRows, year);
  const winners = starting(eliteRows, year).filter((row) => !droppedInto(row, eliteRows, championRows, year));
  let best: Step[][] = [];
  let bestScore = Infinity;
  let tried = 0;
  const visit = (at: Position): void => {
    tried += 1;
    if (tried > MAX_STEPS) return;
    const used = new Set(at.steps.map((step) => step.winner));
    const nextChampion = champions.find((row) => !used.has(row));
    const nextWinners = winners.filter((row) => !used.has(row));
    if (!nextChampion && !nextWinners.length) {
      const score = looseEnds(region, at);
      if (score < bestScore) [best, bestScore] = [[], score];
      if (score === bestScore) best.push(at.steps);
      return;
    }
    const promoted = nextChampion ? championMove(region, at, nextChampion) : null;
    const moves = [...(promoted ? [promoted] : []), ...nextWinners.flatMap((row) => eliteMoves(region, at, row))];
    for (const move of shuffleInPlace(moves, random)) {
      if (inDateOrder(at.steps, move.steps[move.steps.length - 1])) visit(move);
    }
  };
  visit({
    elite: eliteRows.filter((row) => heldBefore(row, year)),
    champion: championRows.find((row) => heldBefore(row, year)) ?? null,
    steps: [],
  });
  return best;
}

export interface MonthRules {
  year: number;
  weights: ReadonlyMap<number, number>;
  /** Smaller is better: clashes a month would cause for the change. */
  cost: (step: Pick<OrderedChange, 'winner' | 'loser' | 'scope'>, month: number) => number;
  /** The month the author's notes give for a change, if any. */
  known: (step: Pick<OrderedChange, 'winner' | 'scope'>) => number | undefined;
  /** Whether the author says the winner was given the seat without a tour. */
  untoured: (step: Pick<OrderedChange, 'winner' | 'scope'>) => boolean;
  /** Changes of the Grand title this year, which regional swaps share a month with. */
  grand: readonly SeatChange[];
}

/** The month a change must have: its exact date, the author's notes, or one set by the Grand title changing hands. */
function fixedMonth(step: Step, rules: MonthRules): number | undefined {
  const date = exact(step.winner.starts_on);
  if (date) return monthOf(date);
  const known = rules.known(step);
  if (known !== undefined) return known;
  const promotion = rules.grand.find((change) => change.winnerId === step.left?.trainer_id)?.month;
  if (promotion !== undefined) return Math.min(Math.floor(promotion) + 1, LAST_MONTH);
  return step.swap ? rules.grand.find((change) => change.loserId === step.winner.trainer_id)?.month : undefined;
}

/** Whether the year has enough months around the changes dated by the author's notes. */
function hasRoom(steps: readonly Step[], rules: MonthRules): boolean {
  const months = [...rules.weights.keys()];
  return steps.every((step, index) => {
    const known = rules.known(step);
    if (known === undefined) return true;
    return months.filter((month) => month < known).length >= index && months.filter((month) => month > known).length >= steps.length - 1 - index;
  });
}

/** Months for the changes in order, one each, avoiding clashes where possible. */
function drawMonths(steps: readonly Step[], rules: MonthRules, random: () => number): number[] {
  const fixed = steps.map((step) => fixedMonth(step, rules));
  let best: number[] = [];
  let bestCost = Infinity;
  for (let draw = 0; draw < MONTH_DRAWS && bestCost > 0; draw += 1) {
    const open = new Map(rules.weights);
    for (const month of fixed) if (month !== undefined) open.delete(Math.floor(month));
    const drawn = steps.flatMap((_, index) => {
      if (fixed[index] !== undefined) return [];
      const month = drawMonth(open, random);
      if (month === undefined) return [];
      open.delete(month);
      return [month];
    });
    drawn.sort((a, b) => a - b);
    const months = fixed.map((month) => month ?? drawn.shift() ?? 1);
    const outOfOrder = months.filter((month, index) => index > 0 && month <= months[index - 1]).length;
    const clashes = steps.reduce(
      (total, step, index) => total + (fixed[index] === undefined ? rules.cost(step, months[index]) : 0),
      0,
    );
    const rushed = steps.filter((step, index) => {
      const before = steps
        .slice(0, index)
        .findLastIndex((other) => other.scope.kind === step.scope.kind && (step.scope.kind !== 'elite_four' || other.winner === step.loser));
      return before >= 0 && months[index] - months[before] < USUAL_STAY;
    }).length;
    const cost = outOfOrder * steps.length * MONTH_DRAWS + clashes + rushed;
    if (cost < bestCost) [best, bestCost] = [months, cost];
  }
  return best;
}

/** One region's title changes of the year, in order, with months. */
export function orderRegionChanges(
  rows: SeatRows,
  regionId: number,
  rules: MonthRules,
  random: () => number,
): OrderedChange[] {
  const elite: TitleScopeKey = { kind: 'elite_four', region_id: regionId };
  const champion: TitleScopeKey = { kind: 'champion', region_id: regionId };
  const region: Region = {
    elite,
    champion,
    eliteRows: rows(elite),
    championRows: rows(champion),
    grandRows: rows({ kind: 'grand_champion', region_id: null }),
    year: rules.year,
    untoured: rules.untoured,
  };
  const found = bestOrders(region, random);
  const roomy = found.filter((order) => hasRoom(order, rules));
  const orders = roomy.length ? roomy : found;
  const steps = orders.at(0) ?? [];
  const months = drawMonths(steps, rules, random);
  return steps.map((step, index) => {
    const losers = orders.flatMap((order) => order.find((other) => other.winner === step.winner)?.loser ?? []);
    return { ...step, possibleLosers: [...new Set(losers)], month: months[index] };
  });
}

/** The year's Grand title changes. A Grand Champion who takes no regional title afterwards left unbeaten. */
export function orderGrandChanges(
  rows: SeatRows,
  regionIds: readonly number[],
  rules: MonthRules,
  random: () => number,
): OrderedChange[] {
  const { year } = rules;
  const scope: TitleScopeKey = { kind: 'grand_champion', region_id: null };
  const grandRows = rows(scope);
  const beaten = (row: ReignDraft): boolean =>
    regionIds.some((id) => {
      const seat = rows({ kind: 'champion', region_id: id });
      return seat.some((title) => title.trainer_id === row.trainer_id && droppedInto(title, seat, grandRows, year));
    });
  let holder = grandRows.find((row) => heldBefore(row, year)) ?? null;
  const steps = starting(grandRows, year).map((winner): Step => {
    const loser = holder && beaten(holder) ? holder : null;
    holder = winner;
    return { scope, winner, loser, swap: false };
  });
  const months = drawMonths(steps, rules, random);
  return steps.map((step, index) => {
    const succession = step.loser === null && exact(step.winner.starts_on) === null;
    const before = Math.floor(months[index - 1] ?? 0);
    return {
      ...step,
      possibleLosers: step.loser ? [step.loser] : [],
      month: succession ? Math.min(before + GRAND_SUCCESSION, LAST_MONTH) : months[index],
    };
  });
}
