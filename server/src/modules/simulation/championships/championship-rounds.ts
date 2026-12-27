import { shuffled } from '../../competitions/championships/championship-bracket';

// Who meets whom, and who goes through. Seed 1 is the best.

export const GROUPS = 64;
export const QUALIFIER_PLACES = GROUPS * 4;
export const KNOCKOUT_PLACES = GROUPS * 2;

export interface Entrant {
  id: number;
  seed: number;
}

export interface PlayedMatch {
  participant_a_id: number;
  participant_b_id: number;
  winner_id: number | null;
  score_a: number | null;
  score_b: number | null;
}

export type Pairing = readonly [number, number];

interface QualifyingRecord extends Entrant {
  wins: number;
  met: Set<number>;
}

/** Sitting out a round for want of an opponent counts as a win. */
function qualifyingRecords(
  entrants: readonly Entrant[],
  matches: readonly PlayedMatch[],
  roundsPlayed: number,
): Map<number, QualifyingRecord> {
  const records = new Map(entrants.map((entrant) => [entrant.id, { ...entrant, wins: roundsPlayed, met: new Set<number>() }]));
  for (const { participant_a_id: a, participant_b_id: b, winner_id: winner } of matches) {
    records.get(a)?.met.add(b);
    records.get(b)?.met.add(a);
    const loser = records.get(winner === a ? b : a);
    if (loser) loser.wins -= 1;
  }
  return records;
}

/** Pairs trainers with the same record who have not met; an odd one out is among the worst records. */
export function pairQualifying(
  entrants: readonly Entrant[],
  matches: readonly PlayedMatch[],
  roundsPlayed: number,
  random: () => number,
): Pairing[] {
  const waiting = shuffled([...qualifyingRecords(entrants, matches, roundsPlayed).values()], random).sort(
    (a, b) => b.wins - a.wins,
  );
  const pairings: Pairing[] = [];
  for (let next = waiting.shift(); next && waiting.length > 0; next = waiting.shift()) {
    const { id, met } = next;
    const fresh = waiting.findIndex((other) => !met.has(other.id));
    const [opponent] = waiting.splice(Math.max(0, fresh), 1);
    pairings.push([id, opponent.id]);
  }
  return pairings;
}

/** The best records go through; opponents who won more break ties, then seeds. */
export function qualifiersOf(entrants: readonly Entrant[], matches: readonly PlayedMatch[], roundsPlayed: number): Entrant[] {
  const records = qualifyingRecords(entrants, matches, roundsPlayed);
  const opponentWins = ({ met }: QualifyingRecord): number =>
    [...met].reduce((total, id) => total + (records.get(id)?.wins ?? 0), 0);
  return [...records.values()]
    .sort((a, b) => b.wins - a.wins || opponentWins(b) - opponentWins(a) || a.seed - b.seed)
    .slice(0, QUALIFIER_PLACES);
}

/** Groups of four, best first, with the seeds spread so every group is about as strong. */
export function drawGroups<T extends Entrant>(entrants: readonly T[]): T[][] {
  const bySeed = [...entrants].sort((a, b) => a.seed - b.seed);
  return Array.from({ length: GROUPS }, (_, group) =>
    [group, 2 * GROUPS - 1 - group, 2 * GROUPS + group, 4 * GROUPS - 1 - group].map((place) => bySeed[place]),
  );
}

/** Places in a group that meet in each of its three rounds. */
const GROUP_ROUNDS = [
  [[0, 3], [1, 2]],
  [[0, 2], [1, 3]],
  [[0, 1], [2, 3]],
];

export const groupPairings = (groups: readonly (readonly Entrant[])[]): Pairing[][] =>
  GROUP_ROUNDS.map((round) => groups.flatMap((group) => round.map(([a, b]): Pairing => [group[a].id, group[b].id])));

/** First and second of a group, by wins, then knockouts for and against, then seed. */
function topTwo<T extends Entrant>(group: readonly T[], matches: readonly PlayedMatch[]): [T, T] {
  const table = group.map((entrant) => {
    let wins = 0;
    let margin = 0;
    for (const match of matches) {
      if (match.participant_a_id !== entrant.id && match.participant_b_id !== entrant.id) continue;
      if (match.winner_id === entrant.id) wins += 1;
      const lead = (match.score_a ?? 0) - (match.score_b ?? 0);
      margin += match.participant_a_id === entrant.id ? lead : -lead;
    }
    return { entrant, wins, margin };
  });
  table.sort((a, b) => b.wins - a.wins || b.margin - a.margin || a.entrant.seed - b.entrant.seed);
  return [table[0].entrant, table[1].entrant];
}

/** Seeds in bracket order: neighbours meet, and the best two can only meet in the final. */
function bracketOrder(size: number): number[] {
  let order = [0];
  while (order.length < size) order = order.flatMap((seed) => [seed, 2 * order.length - 1 - seed]);
  return order;
}

/**
 * The knockout in bracket order, with new seeds. Group winners are seeded ahead of runners-up and meet one first,
 * never the one from their own group.
 */
export function drawKnockout<T extends Entrant>(entrants: readonly T[], matches: readonly PlayedMatch[]): T[] {
  const finishers = drawGroups(entrants).map((group) => {
    const ids = new Set(group.map(({ id }) => id));
    const [winner, runnerUp] = topTwo(group, matches.filter((match) => ids.has(match.participant_a_id)));
    return { winner, runnerUp };
  });
  const winners = [...finishers].sort((a, b) => a.winner.seed - b.winner.seed);
  const runnersUp = [...finishers].sort((a, b) => a.runnerUp.seed - b.runnerUp.seed);
  for (const [place, group] of winners.entries()) {
    const opponent = GROUPS - 1 - place;
    if (runnersUp[opponent] !== group) continue;
    const swap = opponent === 0 ? 1 : opponent - 1;
    [runnersUp[opponent], runnersUp[swap]] = [runnersUp[swap], runnersUp[opponent]];
  }
  const seeded = [...winners.map(({ winner }) => winner), ...runnersUp.map(({ runnerUp }) => runnerUp)];
  return bracketOrder(KNOCKOUT_PLACES).map((place) => ({ ...seeded[place], seed: place + 1 }));
}

/** The next round: winners of neighbouring matches meet. */
export const nextKnockout = (winners: readonly number[]): Pairing[] =>
  winners.flatMap((winner, index): Pairing[] => (index % 2 === 0 ? [[winner, winners[index + 1]]] : []));
