import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expectedScore, rateMatch } from './pwtr';

const close = (actual: number, expected: number): void => {
  assert.ok(Math.abs(actual - expected) < 0.01, `${actual} is not ${expected}`);
};

describe('PWTR', () => {
  it('expects a trainer 600 points better to win ten times out of eleven', () => {
    close(expectedScore(4200, 3600), 10 / 11);
    close(expectedScore(3600, 4200), 1 / 11);
  });

  // Worked out by hand: 12 x (1 + 3 e^(-matches/20) + 80 |form|^3) x (result - expected).
  it('gives a new trainer more for the same win than a settled one loses', () => {
    const { winner, loser } = rateMatch({ rating: 3500, matches: 0, form: 0 }, { rating: 3500, matches: 60, form: 0 });
    close(winner.rating, 3524.06);
    close(loser.rating, 3493.04);
    assert.deepEqual([winner.matches, loser.matches], [1, 61]);
    close(winner.form, 0.05);
    close(loser.form, -0.05);
  });

  it('moves faster while results keep beating the rating', () => {
    const steady = rateMatch({ rating: 3500, matches: 400, form: 0 }, { rating: 3500, matches: 400, form: 0 });
    const rising = rateMatch({ rating: 3500, matches: 400, form: 0.4 }, { rating: 3500, matches: 400, form: 0 });
    close(steady.winner.rating - 3500, 6.06);
    close(rising.winner.rating - 3500, 39.08);
  });
});
