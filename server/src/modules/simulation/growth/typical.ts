import { RATING_MAP } from '../../../reference-data/conversions/conversions';

// What is typical for a trainer's age. The numbers come from change 026's growth trials.

/** Children start this many overall points lower and catch up through their teens, nearly all of it by 20. */
const CHILDHOOD = { most: 17, from: 8, pace: 6, bend: 1.6 };

/** How far a trainer of an age still is below what they typically grow into: about 9 at 12, 3 at 16 and under 1 at 20. */
export const childhoodGap = (age: number): number =>
  CHILDHOOD.most * Math.exp(-((Math.max(0, age - CHILDHOOD.from) / CHILDHOOD.pace) ** CHILDHOOD.bend));

/** Rises smoothly from 0 to 1, passing a half at 0. */
export const curve = (value: number): number => 1 / (1 + Math.exp(-value));

const PRIME = 66.3;
const OLD_AGE = { most: 9, age: 70, spread: 6 };
/** What age has taken away: about 1 point at 58, 2 at 63 and half of it at 70. */
export const slide = (age: number): number => OLD_AGE.most * curve((age - OLD_AGE.age) / OLD_AGE.spread);

export const typicalOverall = (age: number): number => PRIME - childhoodGap(age) - slide(age);

/** The level that suits a trainer's Pokemon rises this much with each overall point, as in the generator. */
export const LEVELS_PER_POINT = 0.65;

/** The PWTR that goes with an overall rating, read from the table that gave everyone theirs. */
export function pwtrFor(overall: number): number {
  const above = RATING_MAP.findLastIndex(([, rating]) => rating >= overall);
  const [highPwtr, high] = RATING_MAP[Math.max(0, above)];
  const [lowPwtr, low] = RATING_MAP[Math.min(RATING_MAP.length - 1, above + 1)];
  return high === low ? highPwtr : lowPwtr + ((overall - low) / (high - low)) * (highPwtr - lowPwtr);
}
