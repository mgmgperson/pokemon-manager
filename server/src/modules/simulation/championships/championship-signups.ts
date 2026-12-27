import { overlaps, type Championship } from './championship-calendar';

// Who chooses which championships for the season.

export interface Hopeful {
  id: number;
  region_id: number;
  birthdate: string;
  overall: number;
  /** Has won a championship or held a title, anywhere. */
  honoured: boolean;
  /** Holds a title now. */
  seated: boolean;
  /** Regions closed to them for good, or while they hold a title there. */
  closed: ReadonlySet<number>;
}

export interface PlannedChampionship extends Championship {
  id: number;
  region_id: number;
}

/** An S-curve from 0 to 1, halfway at 0. */
const curve = (value: number): number => 1 / (1 + Math.exp(-value));

const DAYS_IN_YEAR = 365.25;
const ageOn = (birthdate: string, date: string): number =>
  (Date.parse(date) - Date.parse(birthdate.slice(0, 10))) / 86_400_000 / DAYS_IN_YEAR;

/** Sitting title holders seldom enter another region's championship, and established names seldom travel (author). */
const RARELY = 0.04;

// Change 026's sign-up trials: about half the locals enter, more of the young and the good.
const LOCAL = { least: 0.3, young: 0.45, age: 31, ageSpread: 4, weak: 0.75, good: 0.5, overall: 66, overallSpread: 2 };
export function localChance({ birthdate, overall, seated }: Hopeful, date: string): number {
  const youth = LOCAL.least + LOCAL.young * curve((LOCAL.age - ageOn(birthdate, date)) / LOCAL.ageSpread);
  const strength = LOCAL.weak + LOCAL.good * curve((overall - LOCAL.overall) / LOCAL.overallSpread);
  return youth * strength * (seated ? RARELY : 1);
}

/** Visitors are mostly young, ordinary trainers trying their luck. Raise `overall` for stronger ones, who win more of them. */
const VISITOR = { most: 0.012, age: 25, ageSpread: 3, overall: 70, overallSpread: 2.5 };
function visitorChance({ birthdate, overall, honoured }: Hopeful, date: string): number {
  const youth = curve((VISITOR.age - ageOn(birthdate, date)) / VISITOR.ageSpread);
  const ordinary = curve((VISITOR.overall - overall) / VISITOR.overallSpread);
  return VISITOR.most * youth * ordinary * (honoured ? RARELY : 1);
}

/** The fewer the locals, the more visitors come, smoothly towards this many sign-ups. */
const FULL_FIELD = { signups: 420, spread: 30 };
function visitorPull(locals: number, visitors: number): number {
  const missing = (FULL_FIELD.signups - locals - visitors) / FULL_FIELD.spread;
  return Math.max(1, (visitors + FULL_FIELD.spread * Math.log1p(Math.exp(missing))) / visitors);
}

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

interface SeasonBrief {
  championships: readonly PlannedChampionship[];
  hopefuls: readonly Hopeful[];
  /** How many get through qualifying; the rest may try the region's next one. */
  places: number;
  diceFor: (championship: PlannedChampionship) => () => number;
}

/**
 * The season's choices, by championship. Locals choose first, so nobody travels instead of entering at
 * home. A trainer picks one championship a region and never two that overlap.
 */
export function chooseSeason({ championships, hopefuls, places, diceFor }: SeasonBrief): Map<number, Hopeful[]> {
  const chosen = new Map(championships.map(({ id }): [number, Hopeful[]] => [id, []]));
  const plans = new Map<number, PlannedChampionship[]>();
  const isFree = ({ id, closed }: Hopeful, championship: PlannedChampionship): boolean =>
    !closed.has(championship.region_id) &&
    !(plans.get(id) ?? []).some((plan) => plan.region_id === championship.region_id || overlaps(plan, championship));
  const signUp = (hopeful: Hopeful, championship: PlannedChampionship): void => {
    chosen.get(championship.id)?.push(hopeful);
    plans.set(hopeful.id, [...(plans.get(hopeful.id) ?? []), championship]);
  };
  const dice = new Map(championships.map((championship) => [championship.id, diceFor(championship)]));
  const roll = (id: number): number => (dice.get(id) ?? Math.random)();

  for (const championship of championships)
    for (const hopeful of hopefuls) {
      if (hopeful.region_id !== championship.region_id || !isFree(hopeful, championship)) continue;
      if (roll(championship.id) < localChance(hopeful, championship.start_date)) signUp(hopeful, championship);
    }

  /** Locals expected back after going out in qualifying earlier in the season. */
  const returning = (championship: PlannedChampionship): number =>
    total(
      championships
        .filter((other) => other.region_id === championship.region_id && other.end_date < championship.start_date)
        .map(({ id }) => {
          const field = chosen.get(id) ?? [];
          const locals = field.filter((hopeful) => hopeful.region_id === championship.region_id);
          const goOut = Math.max(0, 1 - places / field.length);
          return goOut * total(locals.map((hopeful) => localChance(hopeful, championship.start_date)));
        }),
    );
  for (const championship of championships) {
    const visitors = hopefuls
      .filter((hopeful) => hopeful.region_id !== championship.region_id && isFree(hopeful, championship))
      .map((hopeful) => ({ hopeful, chance: visitorChance(hopeful, championship.start_date) }));
    const locals = (chosen.get(championship.id)?.length ?? 0) + returning(championship);
    const pull = visitorPull(locals, total(visitors.map(({ chance }) => chance)));
    for (const { hopeful, chance } of visitors) if (roll(championship.id) < chance * pull) signUp(hopeful, championship);
  }
  return chosen;
}
