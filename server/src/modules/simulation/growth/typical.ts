// What is typical for a trainer's age. The numbers come from change 026's growth trials.

/** Children start this many overall points lower and catch up through their teens, nearly all of it by 20. */
const CHILDHOOD = { most: 17, from: 8, pace: 6, bend: 1.6 };

/** How far a trainer of an age still is below what they typically grow into: about 9 at 12, 3 at 16 and under 1 at 20. */
export const childhoodGap = (age: number): number =>
  CHILDHOOD.most * Math.exp(-((Math.max(0, age - CHILDHOOD.from) / CHILDHOOD.pace) ** CHILDHOOD.bend));

/** The level that suits a trainer's Pokemon rises this much with each overall point, as in the generator. */
export const LEVELS_PER_POINT = 0.65;
