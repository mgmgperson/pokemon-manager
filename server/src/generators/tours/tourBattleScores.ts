import type { TourMetadata } from '../../modules/competitions/tours/tour.validation';
import { pickWeighted } from './tourRandom';

// How often the loser of a 6v6 took 0–5 knockouts, in percent: 19,308 simulated title-tour
// battles where each trainer picked from their five best fields (change 024).
const LOSER_SCORE_WEIGHTS = [0.3, 3.2, 11.9, 23.9, 31.8, 28.9] as const;
const LOSER_SCORES = [0, 1, 2, 3, 4, 5] as const;

export function generateTourBattleScores(
  context: Pick<TourMetadata, 'trainer_a_id' | 'trainer_b_id'>,
  winnerId: number,
  random: () => number,
): { score_a: number; score_b: number } {
  if (winnerId !== context.trainer_a_id && winnerId !== context.trainer_b_id) {
    throw new Error('Battle winner must be a tour participant');
  }
  const loser = pickWeighted(LOSER_SCORES, (score) => LOSER_SCORE_WEIGHTS[score], random) ?? 5;
  return {
    score_a: winnerId === context.trainer_a_id ? 6 : loser,
    score_b: winnerId === context.trainer_b_id ? 6 : loser,
  };
}
