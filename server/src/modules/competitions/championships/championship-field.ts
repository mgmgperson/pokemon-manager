import { regionName } from '../title-history/title-history.lookup';
import type { TourState } from '../tours/tour.repository';
import { BRACKET_SIZE } from './championship-bracket';
import { ageInMonth, holdsAt, oldEnough, type Contender } from './championship-roster';

// Which 32 trainers reach the bracket of one championship.

export interface Edition {
  id: number;
  label: string;
  year: number;
  month: number;
  region_id: number;
  winner_id: number;
}

const monthNumber = ({ year, month }: Edition): number => year * 12 + month;

/**
 * Who may still enter: a region once a year and never again after winning it, and one
 * championship a month (author).
 */
export class Entries {
  private readonly taken = new Set<string>();
  private readonly perYear = new Map<string, number>();
  /** The month each trainer first won a region, by trainer and region. */
  private readonly firstWin = new Map<string, number>();

  /** `excused` need no win in that region, so count as past winners from the start. */
  constructor(editions: readonly Edition[], excused: readonly { trainer_id: number; region_id: number }[]) {
    for (const edition of editions) {
      const key = `${String(edition.winner_id)}:${String(edition.region_id)}`;
      this.firstWin.set(key, Math.min(monthNumber(edition), this.firstWin.get(key) ?? Infinity));
    }
    for (const { trainer_id: id, region_id: region } of excused) this.firstWin.set(`${String(id)}:${String(region)}`, 0);
  }

  private keys(edition: Edition, id: number): string[] {
    const { year, month, region_id: region } = edition;
    return [`region:${String(id)}:${String(year)}:${String(region)}`, `month:${String(id)}:${String(year)}:${String(month)}`];
  }
  add(edition: Edition, id: number): void {
    if (this.isTaken(edition, id)) return;
    for (const key of this.keys(edition, id)) this.taken.add(key);
    const year = `${String(id)}:${String(edition.year)}`;
    this.perYear.set(year, (this.perYear.get(year) ?? 0) + 1);
  }
  /** Out before the last 32, which still counts as that year's entry in the region. */
  fall(edition: Edition, id: number): void {
    this.taken.add(this.keys(edition, id)[0]);
  }
  private isTaken(edition: Edition, id: number): boolean {
    return this.keys(edition, id).some((key) => this.taken.has(key));
  }
  private hasWon(edition: Edition, id: number): boolean {
    return (this.firstWin.get(`${String(id)}:${String(edition.region_id)}`) ?? Infinity) < monthNumber(edition);
  }
  blocks(edition: Edition, id: number): boolean {
    return this.isTaken(edition, id) || this.hasWon(edition, id);
  }
  countIn(year: number, id: number): number {
    return this.perYear.get(`${String(id)}:${String(year)}`) ?? 0;
  }
}

/** Sitting title holders may enter other regions' championships, never their own (author). */
export function mayEnter(contender: Contender, edition: Edition): boolean {
  if (!oldEnough(contender, edition.year, edition.month)) return false;
  return holdsAt(contender, edition.month).every(
    ({ scope }) => scope.region_id !== null && scope.region_id !== edition.region_id,
  );
}

/**
 * Championships became mostly for locals after a first win (author). From 2024 nobody may hold
 * Elite Four seats in two regions, so established trainers have little reason to travel.
 */
const LOCAL_ERA = { from: 2010, full: 2024 };
const localness = (year: number): number =>
  Math.min(1, Math.max(0, (year - LOCAL_ERA.from) / (LOCAL_ERA.full - LOCAL_ERA.from)));
/** Visitors who still come win more than their share, so fewer enter than the winners suggest. */
const LOCAL_ERA_VISITORS = 0.5;

/** Regions that have always drawn visitors (WORLD.md). */
const VISITOR_REGIONS = new Set(['Alola', 'Haypi']);
const VISITOR_SHARE = 0.45;
/** Through 2004 about half the winners came from elsewhere; it settled by 2010. */
const EXHIBITION = { until: 2004, settled: 2010, share: 0.5 };
/** Saved winners say how open a region was, pulled towards the average when there are few. */
const AVERAGE = { share: 0.2, weight: 10 };

/** The usual share of the field from other regions, and how local that makes the championship from 0 to 1. */
export function outsiderShare(
  state: TourState,
  { region_id: regionId, year }: Edition,
  editions: readonly Edition[],
  homeOf: (trainerId: number) => number | undefined,
): { share: number; local: number } {
  const winners = editions.filter((entry) => entry.region_id === regionId && entry.year > EXHIBITION.until);
  const outside = winners.filter((entry) => homeOf(entry.winner_id) !== regionId).length;
  const settled = (outside + AVERAGE.share * AVERAGE.weight) / (winners.length + AVERAGE.weight);
  const usual = VISITOR_REGIONS.has(regionName(state.title, regionId)) ? Math.max(VISITOR_SHARE, settled) : settled;
  const fade = (EXHIBITION.settled - year) / (EXHIBITION.settled - EXHIBITION.until);
  const share = Math.max(usual, EXHIBITION.share * Math.min(1, Math.max(0, fade)));
  return {
    share: share * LOCAL_ERA_VISITORS ** localness(year),
    local: localness(year) * Math.max(0, 1 - (usual / VISITOR_SHARE) ** 2),
  };
}

/** Trainers from regions outside the league enter less often, and sitting title holders seldom (author). */
const UNRECOGNIZED_ENTRANT = 0.15;
const SEATED_ENTRANT = 0.05;
/** Past champions, Elite Four and championship winners hardly travel once the local era is full. */
const HONOURED_VISITOR = 0.03;
/**
 * Training became a profession, so ever fewer start competing this young: by 2026 hardly anyone
 * under 13 (author). Grows between the years, and fades around the age.
 */
const LATE_START = { from: 2020, full: 2032, age: 13, spread: 0.7 };
/** Each championship already entered that year makes another less likely. */
const REPEAT_ENTRANT = 0.4;
// Set against the saved winners, who were mostly among the strongest of their time.
const RANK_OFFSET = 80;
const STEEPNESS = 2.2;
/** The more local a championship, the less its visitors are its strongest rivals, so fewer go deep (author). */
const VISITOR_STEEPNESS = 0.4;
/**
 * Anyone can lose before the last 32, so even regulars miss years (author). The chance rises with
 * rank from `best` towards `most`, midway at `halfway`; the draw already keeps weak trainers out.
 */
const EARLY_LOSS = { best: 0.1, most: 0.6, halfway: 300 };

function losesEarly({ rank }: Contender, random: () => number): boolean {
  const { best, most, halfway } = EARLY_LOSS;
  return random() < best + ((most - best) * rank) / (rank + halfway);
}

interface DrawRules {
  likelihood: (contender: Contender) => number;
  /** How much a better rank counts. */
  steepness: number;
  fall: (id: number) => void;
}

/**
 * Draws trainers without repeats; better ranks are likelier. Those who fall in the earlier rounds
 * have used up their entry, and only fill places nobody else can.
 */
function draw(
  pool: readonly Contender[],
  count: number,
  { likelihood, steepness, fall }: DrawRules,
  random: () => number,
): Contender[] {
  const entrants = pool
    .map((contender) => ({
      contender,
      // The smallest of exponential draws picks in proportion to weight.
      order: (-Math.log(1 - random()) * (contender.rank + RANK_OFFSET) ** steepness) / likelihood(contender),
    }))
    .sort((a, b) => a.order - b.order);
  const through: Contender[] = [];
  const fallen: Contender[] = [];
  for (const { contender } of entrants) {
    if (through.length >= count) break;
    (losesEarly(contender, random) ? fallen : through).push(contender);
  }
  const field = [...through, ...fallen.splice(0, count - through.length)];
  for (const { id } of fallen) fall(id);
  return field;
}

export interface FieldBrief {
  roster: readonly Contender[];
  edition: Edition;
  /** The winner and anyone the author has written into this championship. */
  fixed: readonly Contender[];
  /** Written out of this championship by the author. */
  absent: ReadonlySet<number>;
  /** How many of the 32 come from other regions, where there are enough trainers. */
  outsiders: number;
  /** 0 to 1; see `outsiderShare`. */
  local: number;
  entries: Entries;
}

/** The 32 trainers of one edition. */
export function pickField({ roster, edition, fixed, absent, outsiders, local, entries }: FieldBrief, random: () => number): Contender[] {
  const settled = new Set([...absent, ...fixed.map(({ id }) => id)]);
  const open = roster.filter(
    (contender) => !settled.has(contender.id) && mayEnter(contender, edition) && !entries.blocks(edition, contender.id),
  );
  const isHome = (contender: Contender): boolean => contender.homeRegionId === edition.region_id;
  const month = `${String(edition.year)}-${String(edition.month).padStart(2, '0')}`;
  const standing = (contender: Contender): number => {
    const seated = holdsAt(contender, edition.month).length ? SEATED_ENTRANT : 1;
    const honoured = contender.honouredSince !== null && contender.honouredSince < month;
    const stays = honoured && (seated < 1 || !isHome(contender));
    return stays ? seated * HONOURED_VISITOR ** localness(edition.year) : seated;
  };
  const lateStart = Math.min(1, Math.max(0, (edition.year - LATE_START.from) / (LATE_START.full - LATE_START.from)));
  const started = ({ birthdate }: Contender): number => {
    const age = ageInMonth(birthdate, edition.year, edition.month);
    return (1 + Math.exp((LATE_START.age - age) / LATE_START.spread)) ** -lateStart;
  };
  const likelihood = (contender: Contender): number =>
    started(contender) *
    REPEAT_ENTRANT ** entries.countIn(edition.year, contender.id) *
    (contender.unrecognized ? UNRECOGNIZED_ENTRANT : 1) *
    standing(contender);
  const home = open.filter(isHome);
  const others = BRACKET_SIZE - fixed.length;
  const wanted = Math.min(others, BRACKET_SIZE - outsiders - fixed.filter(isHome).length);
  const fall = (id: number): void => {
    entries.fall(edition, id);
  };
  const locals = draw(home, Math.max(0, wanted), { likelihood, steepness: STEEPNESS, fall }, random);
  const visitors = draw(
    open.filter((contender) => !isHome(contender)),
    others - locals.length,
    { likelihood, steepness: STEEPNESS + (VISITOR_STEEPNESS - STEEPNESS) * local, fall },
    random,
  );
  return [...fixed, ...locals, ...visitors];
}
