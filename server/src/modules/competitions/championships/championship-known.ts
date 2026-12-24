import { RequestError } from '../../../infrastructure/http/request-error';
import type { BracketMatch, Ranked } from './championship-bracket';
import { generateLoserScore, shuffled } from './championship-bracket';

// Brackets built around matches the author has written down for a save.

export interface KnownMatch {
  /** Trainers left in that round: 32 down to 2 for the final. */
  round: number;
  /** Null when the notes only say who went out in this round. */
  winnerId: number | null;
  loserId: number;
  /** Null when the notes give no score. */
  loserScore: number | null;
}

const ROUNDS = [2, 4, 8, 16, 32];
/** How much a better rank counts for an unwritten place: going deep takes more than reaching the last 32. */
const DEPTH_WEIGHT: Record<number, number> = { 2: 2, 4: 2, 8: 2, 16: 1, 32: 0 };
const RANK_OFFSET = 15;

/** The unused trainers, likeliest to have come this far first. */
function byLikelihood(spare: readonly Ranked[], round: number, random: () => number): Ranked[] {
  return spare
    .map((trainer) => ({ trainer, order: -Math.log(1 - random()) * (trainer.rank + RANK_OFFSET) ** DEPTH_WEIGHT[round] }))
    .sort((a, b) => a.order - b.order)
    .map(({ trainer }) => trainer);
}

/** People whose defeat is not written down, or not by whom, by the last round they won. */
function unwrittenExits(championId: number, known: readonly KnownMatch[]): Map<number, number> {
  const lost = new Set(known.map((match) => match.loserId));
  const exits = new Map<number, number>();
  for (const { winnerId, loserId, round } of known) {
    if (winnerId === null) exits.set(loserId, round * 2);
    else if (winnerId !== championId && !lost.has(winnerId)) exits.set(winnerId, Math.min(round, exits.get(winnerId) ?? round));
  }
  return exits;
}

/**
 * Works back from the final. Every written match happens as written, trainers whose defeat is
 * missing go out in the round after their last win, and `spare` fills the other places.
 */
export function knownBracket<T extends Ranked>(
  championId: number,
  known: readonly KnownMatch[],
  field: readonly T[],
  random: () => number,
): { bracket: T[]; rounds: BracketMatch[][] } {
  const named = new Set([championId, ...known.flatMap((match) => [match.winnerId, match.loserId])]);
  const exits = unwrittenExits(championId, known);
  const ranked = new Map<number, Ranked>(field.map((trainer) => [trainer.id, trainer]));
  const score = (winnerId: number, loserId: number): number => {
    const [winner, loser] = [ranked.get(winnerId), ranked.get(loserId)];
    if (!winner || !loser) throw new Error('A written trainer is missing from the field');
    return generateLoserScore(winner, loser, random);
  };
  let spare: Ranked[] = field.filter((trainer) => !named.has(trainer.id));
  let level = [championId];
  let used = 0;
  const played: { round: number; pair: number[]; winnerId: number; loserScore: number }[] = [];
  for (const round of ROUNDS) {
    const written = level.map((id) => known.find((match) => match.round === round && match.winnerId === id));
    used += written.filter(Boolean).length;
    const leaving = shuffled([...exits].filter(([, lastWin]) => lastWin === round * 2).map(([id]) => id), random);
    const open = shuffled([...written.keys()].filter((index) => !written[index]), random);
    const drawn = byLikelihood(spare, round, random).slice(0, Math.max(0, open.length - leaving.length)).map(({ id }) => id);
    if (leaving.length > open.length) throw contradiction(round);
    spare = spare.filter(({ id }) => !drawn.includes(id));
    const losers = new Map([...leaving, ...drawn].map((id, index) => [open[index], id]));
    level = level.flatMap((winnerId, index) => {
      const loserId = written[index]?.loserId ?? losers.get(index);
      if (loserId === undefined) throw new Error('Too few trainers for the bracket');
      const pair = random() < 0.5 ? [winnerId, loserId] : [loserId, winnerId];
      played.push({ round, pair, winnerId, loserScore: written[index]?.loserScore ?? score(winnerId, loserId) });
      return pair;
    });
  }
  if (used !== known.filter((match) => match.winnerId !== null).length || new Set(level).size !== level.length) throw contradiction(null);
  const placeOf = new Map(level.map((id, place) => [id, place]));
  const place = (id: number): number => placeOf.get(id) ?? 0;
  const bracket = level.flatMap((id) => field.filter((trainer) => trainer.id === id));
  const rounds = [...ROUNDS].reverse().map((round) =>
    played
      .filter((match) => match.round === round)
      .map(({ pair: [a, b], winnerId, loserScore }) => ({ a: place(a), b: place(b), winner: place(winnerId), loser_score: loserScore })),
  );
  return { bracket, rounds };
}

function contradiction(round: number | null): RequestError {
  const where = round === null ? '' : ` in the round of ${String(round)}`;
  return new RequestError(409, `The written matches contradict each other${where}.`);
}
