import type { TourStrengthFields } from '../../modules/competitions/tours/tour.validation';
import { pickWeighted } from './tourRandom';

// Counts indexed by the losing trainer's knockouts (0–5), benchmarked against
// the singles engine. Add-one smoothing retains rare legal outcomes. Historical
// proposals use relative strength, not today's rosters or reconstructed ratings.
const EVEN = [0, 0, 3, 24, 592, 2373] as const;
const MARGINS = {
  slight: { favorite: [0, 0, 2, 47, 642, 1561], upset: [0, 0, 0, 23, 435, 1275] },
  clear: { favorite: [0, 1, 1, 68, 850, 1663], upset: [0, 0, 1, 15, 267, 1120] },
  overwhelming: { favorite: [0, 0, 6, 161, 1190, 1696], upset: [0, 0, 0, 10, 204, 722] },
} as const;
const LOSER_SCORES = [0, 1, 2, 3, 4, 5] as const;

export function generateTourBattleScores(
  context: TourStrengthFields,
  winnerId: number,
  random: () => number,
): { score_a: number; score_b: number } {
  if (winnerId !== context.trainer_a_id && winnerId !== context.trainer_b_id) {
    throw new Error('Battle winner must be a tour participant');
  }
  const strength = context.relative_strength;
  const side = context.favored_trainer_id === winnerId ? 'favorite' : 'upset';
  const observed = strength === 'even' ? EVEN : MARGINS[strength][side];
  const loser = pickWeighted(LOSER_SCORES, (score) => observed[score] + 1, random) ?? 5;
  return {
    score_a: winnerId === context.trainer_a_id ? 6 : loser,
    score_b: winnerId === context.trainer_b_id ? 6 : loser,
  };
}
