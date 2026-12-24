// When tours can be held (WORLD.md, title challenge cycle).

const MONTHS_PER_YEAR = 12;
/** PPL season 1 began in November 2027, so its first May playoffs were in 2028. */
const FIRST_PPL_PLAYOFFS = 2028;
const ALL_STAR_MONTH = 3;
const PLAYOFF_MONTH = 5;
const WORLD_CUP_MONTH = 7;
const FIRST_WORLD_CUP = 2026;
const WORLD_CUP_INTERVAL = 4;
/** The All-Star weekend keeps March light. */
const LIGHT_MONTH_WEIGHT = 0.4;

/** How likely a tour is in each month that can hold one, up to the save date. */
export function tourMonthWeights(year: number, gameDate: string): Map<number, number> {
  const weights = new Map<number, number>();
  for (let month = 1; month <= MONTHS_PER_YEAR; month += 1) {
    if (`${String(year)}-${String(month + 1).padStart(2, '0')}-01` > gameDate) break;
    weights.set(month, 1);
  }
  if (year >= FIRST_WORLD_CUP && (year - FIRST_WORLD_CUP) % WORLD_CUP_INTERVAL === 0) weights.delete(WORLD_CUP_MONTH);
  if (year >= FIRST_PPL_PLAYOFFS) {
    weights.delete(PLAYOFF_MONTH);
    if (weights.has(ALL_STAR_MONTH)) weights.set(ALL_STAR_MONTH, LIGHT_MONTH_WEIGHT);
  }
  return weights;
}

/** Draws one of the months by weight; undefined when none are left. */
export function drawMonth(weights: ReadonlyMap<number, number>, random: () => number): number | undefined {
  const entries = [...weights];
  let left = random() * entries.reduce((total, [, weight]) => total + weight, 0);
  for (const [month, weight] of entries) {
    left -= weight;
    if (left < 0) return month;
  }
  return entries.at(-1)?.[0];
}
