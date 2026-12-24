import { pickWeighted } from '../../../generators/tours/tourRandom';

// A round of 32 played down to one winner. Places in the bracket are 0-31; neighbours meet first.

export const BRACKET_SIZE = 32;
const SECTIONS = 8;
/** Which of the eight best starts each section, so the best two can only meet in the final. */
const SECTION_SEEDS = [0, 7, 4, 3, 2, 5, 6, 1];

export interface BracketMatch {
  /** Places in the bracket. */
  a: number;
  b: number;
  winner: number;
  /** Pokemon the loser knocked out; the winner took all six. */
  loser_score: number;
}

export interface Ranked {
  id: number;
  rank: number;
}

export function shuffled<T>(values: readonly T[], random: () => number): T[] {
  return values
    .map((value) => ({ value, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ value }) => value);
}

/** The eight best in separate sections, everyone else drawn at random. */
export function drawBracket<T extends Ranked>(field: readonly T[], random: () => number): T[] {
  const byRank = [...field].sort((a, b) => a.rank - b.rank || a.id - b.id);
  const rest = shuffled(byRank.slice(SECTIONS), random);
  return SECTION_SEEDS.flatMap((seed, section) => [byRank[seed], ...rest.slice(section * 3, section * 3 + 3)]);
}

/** Softens ranks so #1 against #5 is close to even while #5 against #300 is not. */
const RANK_OFFSET = 15;
const chance = (a: Ranked, b: Ranked): number =>
  (b.rank + RANK_OFFSET) / (a.rank + RANK_OFFSET + b.rank + RANK_OFFSET);

// How often the loser knocks out 0-5, in percent, by the chance the ranks gave the winner: 42,224
// simulated singles on a neutral field between drafted entrants (change 025).
const LOSER_SCORES = [0, 1, 2, 3, 4, 5] as const;
const UPSET = { chance: 0.06, weights: [0, 0.4, 2.2, 8.9, 29, 59.5] };
const EVEN = { chance: 0.5, weights: [0, 0.8, 4.7, 15.7, 34, 44.7] };
const MISMATCH = { chance: 0.94, weights: [0.2, 2.7, 12.3, 25.5, 33.4, 25.9] };

/** How many the loser knocked out: closest in an upset, most one-sided when far better ranked. */
export function generateLoserScore(winner: Ranked, loser: Ranked, random: () => number): number {
  const won = chance(winner, loser);
  const [low, high] = won < EVEN.chance ? [UPSET, EVEN] : [EVEN, MISMATCH];
  const share = Math.min(1, Math.max(0, (won - low.chance) / (high.chance - low.chance)));
  const weight = (score: number): number => low.weights[score] + (high.weights[score] - low.weights[score]) * share;
  return pickWeighted(LOSER_SCORES, weight, random) ?? 5;
}

/** Every round from 32 to the final; the known winner wins each of their matches. */
export function playBracket(bracket: readonly Ranked[], winnerId: number, random: () => number): BracketMatch[][] {
  const rounds: BracketMatch[][] = [];
  let places = bracket.map((_, place) => place);
  while (places.length > 1) {
    const round: BracketMatch[] = [];
    for (let index = 0; index < places.length; index += 2) {
      const [a, b] = [places[index], places[index + 1]];
      const roll = random() < chance(bracket[a], bracket[b]);
      const aWins = bracket[a].id === winnerId || (bracket[b].id !== winnerId && roll);
      const [winner, loser] = aWins ? [a, b] : [b, a];
      round.push({ a, b, winner, loser_score: generateLoserScore(bracket[winner], bracket[loser], random) });
    }
    rounds.push(round);
    places = round.map((match) => match.winner);
  }
  return rounds;
}

/** Whether each round pairs the winners of the one before, in bracket order. */
export function isPlayable(rounds: readonly (readonly BracketMatch[])[]): boolean {
  let places = Array.from({ length: BRACKET_SIZE }, (_, place) => place);
  for (const round of rounds) {
    const fits =
      round.length * 2 === places.length &&
      round.every(({ a, b, winner }, index) => a === places[index * 2] && b === places[index * 2 + 1] && [a, b].includes(winner));
    if (!fits) return false;
    places = round.map((match) => match.winner);
  }
  return places.length === 1;
}
