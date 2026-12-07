/**
 * Draws one item in proportion to its weight with a single random number.
 * Returns undefined, without drawing, when no positive finite total exists.
 */
export function pickWeighted<T>(
  items: readonly T[],
  weight: (item: T) => number,
  random: () => number,
): T | undefined {
  const weights = items.map(weight);
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (items.length === 0 || !Number.isFinite(total) || total <= 0) return undefined;
  let draw = random() * total;
  for (const [index, item] of items.entries()) {
    draw -= weights[index];
    if (draw < 0) return item;
  }
  return items.at(-1);
}

/** Fisher–Yates shuffle from the last element, in place. */
export function shuffleInPlace<T>(values: T[], random: () => number): T[] {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(random() * (index + 1));
    [values[index], values[selected]] = [values[selected], values[index]];
  }
  return values;
}
