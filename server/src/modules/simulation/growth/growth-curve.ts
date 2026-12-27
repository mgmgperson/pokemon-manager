import { childhoodGap, curve, slide, typicalOverall } from './typical';

// How one trainer changes in one month: age, training, luck in spurts, and a light pull towards what is typical.
// Nobody is marked as a future star or a future disappointment. The settings come from change 026's growth trials.

const MONTHS = 12;

/** A good month tends to follow a good month, which is how children shoot up. */
const SPURT = { kept: 0.8, fresh: 0.6 };
/** What twelve such months add up to, compared with one, so that yearly luck can be set below. */
const SPURT_YEAR = Math.sqrt(
  Array.from({ length: MONTHS }, (_, apart) => (apart === 0 ? MONTHS : 2 * (MONTHS - apart)) * SPURT.kept ** apart).reduce((sum, part) => sum + part, 0),
);

/** How much of their growing years someone still has: nearly all as a young teenager, half at 23. */
const youth = (age: number): number => curve((23 - age) / 2);

/** The better someone is, the less a month changes them: about half as much at 80. */
const SETTLED = { most: 0.6, overall: 75, spread: 3.5 };
const settling = (overall: number): number => 1 - SETTLED.most * curve((overall - SETTLED.overall) / SETTLED.spread);

/** Overall points a year of luck typically moves someone, before settling. */
const LUCK = { adult: 1.15, young: 2.9 };
/** Overall points a year for training better than most trainers of the same level, before settling. */
const TRAINING = { adult: 0.2, young: 1.3 };
const yearly = ({ adult, young }: { adult: number; young: number }, { age, overall }: { age: number; overall: number }): number =>
  (adult + young * youth(age)) * settling(overall);

/**
 * The share of the distance to typical that is lost in a year. It fades out for the very good at any age. Any
 * stronger and hardly any young star stays one; any weaker and the world fills up with stars.
 */
const PULL = { adult: 0.05, young: 0.025, age: 32, ageSpread: 6, eased: 0.95, overall: 77.5, overallSpread: 2 };
const yearlyPull = (age: number, overall: number): number =>
  (PULL.adult + PULL.young * curve((PULL.age - age) / PULL.ageSpread)) * (1 - PULL.eased * curve((overall - PULL.overall) / PULL.overallSpread));

/** How much good conditioning slows the slide of old age: about a third less for someone better than most. */
const CONDITIONING = 0.7;

const LEAST_OVERALL = 1;
const MOST_OVERALL = 99;

export interface TrainerForm {
  age: number;
  /** Exact, where the save shows a whole number. */
  overall: number;
  /** This month's luck so far; 0 is an ordinary month. */
  luck: number;
  /** Compared with trainers of the same level: 0 is ordinary, 1 is better than about five in six. */
  training: number;
  conditioning: number;
}

/** A number around 0, usually within 1 of it. */
export const spreadDice = (random: () => number): number =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

export const nextLuck = (luck: number, random: () => number): number => SPURT.kept * luck + SPURT.fresh * spreadDice(random);

export function overallNextMonth({ age, overall, luck, training, conditioning }: TrainerForm): number {
  const later = age + 1 / MONTHS;
  const growingUp = childhoodGap(age) - childhoodGap(later);
  const growingOld = (slide(later) - slide(age)) * 2 * curve(-CONDITIONING * conditioning);
  const change =
    growingUp -
    growingOld +
    (yearly(LUCK, { age, overall }) * luck) / SPURT_YEAR +
    (yearly(TRAINING, { age, overall }) * training) / MONTHS -
    (yearlyPull(age, overall) / MONTHS) * (overall - typicalOverall(age));
  return Math.min(MOST_OVERALL, Math.max(LEAST_OVERALL, overall + change));
}

/** Rounds up or down by chance, so changes smaller than a whole point still add up over the months. */
export const roundByChance = (value: number, random: () => number): number => Math.floor(value + random());

/** Pokemon make up nine tenths of what they lack in a year. */
const TRAINED_IN_A_MONTH = 1 - 0.1 ** (1 / MONTHS);
/** The overall a trainer's Pokemon have been trained up to. It never drops. */
export const trainedNextMonth = (trained: number, overall: number): number => trained + Math.max(0, overall - trained) * TRAINED_IN_A_MONTH;

const NORMAL_MOST_LEVEL = 100;
/** Gains fade out over about this many levels. */
const FADE = 8;
/** The Pokemon a trainer has relied on for years can pass level 100, more often for better trainers. */
const ACE = { overall: 90, spread: 3, years: 8, fade: 15 };

export interface PokemonForm {
  level: number;
  /** Years with the trainer when it is their highest-level Pokemon, otherwise null. */
  yearsAsAce: number | null;
}

/** How much of a gain a Pokemon still makes at its level, from 1 down to 0. */
export function roomToGrow({ level, yearsAsAce }: PokemonForm, overall: number): number {
  const normal = level >= NORMAL_MOST_LEVEL ? 0 : 1 - Math.exp((level - NORMAL_MOST_LEVEL) / FADE);
  if (yearsAsAce === null) return normal;
  const beyond = Math.exp(-Math.max(0, level - NORMAL_MOST_LEVEL) / ACE.fade);
  return Math.max(normal, curve((overall - ACE.overall) / ACE.spread) * (1 - Math.exp(-yearsAsAce / ACE.years)) * beyond);
}

/** New Pokemon come mostly to the young and to small rosters, and better trainers settle at larger ones. */
const JOINING = { always: 0.12, age: 24, ageSpread: 5, roster: 17, extra: 8, overall: 84, overallSpread: 3, rosterSpread: 2.5 };
export function newPokemonChance({ age, overall, roster }: { age: number; overall: number; roster: number }): number {
  const settled = JOINING.roster + JOINING.extra * curve((overall - JOINING.overall) / JOINING.overallSpread);
  const yearly = (JOINING.always + curve((JOINING.age - age) / JOINING.ageSpread)) * curve((settled - roster) / JOINING.rosterSpread);
  return yearly / MONTHS;
}
