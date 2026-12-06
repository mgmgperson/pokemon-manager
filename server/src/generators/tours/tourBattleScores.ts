import type { TourBrief } from '../../modules/competitions/tours/tour.types';

// Counts indexed by losing trainer's knockouts (0–5), benchmarked against the
// singles engine. Add-one smoothing retains rare legal outcomes. Historical
// proposals use relative strength, not today's rosters or reconstructed ratings.
const EVEN = [0, 0, 3, 24, 592, 2373] as const;
const MARGINS = {
  slight: { favorite: [0, 0, 2, 47, 642, 1561], upset: [0, 0, 0, 23, 435, 1275] },
  clear: { favorite: [0, 1, 1, 68, 850, 1663], upset: [0, 0, 1, 15, 267, 1120] },
  overwhelming: { favorite: [0, 0, 6, 161, 1190, 1696], upset: [0, 0, 0, 10, 204, 722] },
} as const;

export function generateTourBattleScores(
  context: Pick<
    TourBrief,
    'trainer_a_id' | 'trainer_b_id' | 'relative_strength' | 'favored_trainer_id'
  >,
  winnerId: number,
  random: () => number,
): { score_a: number; score_b: number } {
  if (![context.trainer_a_id, context.trainer_b_id].includes(winnerId))
    throw new Error('Battle winner must be a tour participant');
  const observed =
    context.relative_strength === 'even'
      ? EVEN
      : MARGINS[context.relative_strength][
          context.favored_trainer_id === winnerId ? 'favorite' : 'upset'
        ];
  const weights = observed.map((count) => count + 1);
  let draw = random() * weights.reduce((sum, weight) => sum + weight, 0),
    loserScore = 5;
  for (let index = 0; index < weights.length; index++) {
    draw -= weights[index];
    if (draw < 0) {
      loserScore = index;
      break;
    }
  }
  return {
    score_a: winnerId === context.trainer_a_id ? 6 : loserScore,
    score_b: winnerId === context.trainer_b_id ? 6 : loserScore,
  };
}
