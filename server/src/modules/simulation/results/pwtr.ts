// How a singles result moves PWTR. The numbers are roughly right, not exact: check them again once trainers
// grow, and when the PPL sets how often they really play.

export interface PwtrRecord {
  rating: number;
  /** Rated matches played so far. */
  matches: number;
  /** Running average of result minus expected: above 0 when winning more than the rating says. */
  form: number;
}

/** A trainer this many points better wins ten times out of eleven. */
const SCALE = 600;
/** What a settled trainer's match is worth. */
const BASE_POINTS = 12;
/** A new trainer's matches are worth this much more, fading as they play. */
const NEW_EXTRA = 3;
const NEW_FADE_MATCHES = 20;
/** How much form adds, and how much each match weighs in it. */
const FORM_EXTRA = 80;
const FORM_WEIGHT = 0.1;
/** Cubed, so ordinary luck adds next to nothing. The most sensitive number here: squared, the top runs away. */
const FORM_POWER = 3;

/** How often the first rating should beat the second, from 0 to 1. */
export const expectedScore = (rating: number, opponent: number): number => 1 / (1 + 10 ** ((opponent - rating) / SCALE));

function afterMatch({ rating, matches, form }: PwtrRecord, surprise: number): PwtrRecord {
  const newForm = (1 - FORM_WEIGHT) * form + FORM_WEIGHT * surprise;
  const worth = BASE_POINTS * (1 + NEW_EXTRA * Math.exp(-matches / NEW_FADE_MATCHES) + FORM_EXTRA * Math.abs(newForm) ** FORM_POWER);
  return { rating: rating + worth * surprise, matches: matches + 1, form: newForm };
}

/** Both trainers after one match. What one gains is not always what the other loses, since each has their own pace. */
export function rateMatch(winner: PwtrRecord, loser: PwtrRecord): { winner: PwtrRecord; loser: PwtrRecord } {
  const surprise = 1 - expectedScore(winner.rating, loser.rating);
  return { winner: afterMatch(winner, surprise), loser: afterMatch(loser, -surprise) };
}
