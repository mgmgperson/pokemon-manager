import { generateTourBattleScores } from '../../../generators/tours/tourBattleScores';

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

/** How many the loser knocked out, spread as in title tour battles. */
export function generateLoserScore(random: () => number): number {
  const score = generateTourBattleScores({ trainer_a_id: 0, trainer_b_id: 1 }, 0, random);
  return score.score_b;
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
      round.push({ a, b, winner: aWins ? a : b, loser_score: generateLoserScore(random) });
    }
    rounds.push(round);
    places = round.map((match) => match.winner);
  }
  return rounds;
}
