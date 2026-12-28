import { curve } from '../growth/typical';

const OLD_AGE = { most: 0.22, age: 68, spread: 5 };
/** Someone no longer among the world's best drops out, though a child is given time to grow. */
const FADED = { most: 0.13, overall: 57.5, spread: 2, age: 20, ageSpread: 3 };
/** Anyone may stop for their own reasons, but hardly anyone does at the very top. */
const ANY_REASON = { most: 0.002, overall: 80, spread: 3 };

/** The chance that a trainer leaves the world's top 10,000 at a season's end. */
export const leavingChance = ({ age, overall }: { age: number; overall: number }): number =>
  OLD_AGE.most * curve((age - OLD_AGE.age) / OLD_AGE.spread) +
  FADED.most * curve((FADED.overall - overall) / FADED.spread) * curve((age - FADED.age) / FADED.ageSpread) +
  ANY_REASON.most * curve((ANY_REASON.overall - overall) / ANY_REASON.spread);
