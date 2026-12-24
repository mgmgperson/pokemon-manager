import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { knownBracket, type KnownMatch } from './championship-known';

const field = Array.from({ length: 32 }, (_, index) => ({ id: index + 1, rank: index * 10 }));
const match = (round: number, winnerId: number | null, loserId: number, loserScore: number | null = null): KnownMatch => ({
  round,
  winnerId,
  loserId,
  loserScore,
});

describe('brackets around written matches', () => {
  // 7 beat 6 in the last 16 and 9 beat 8 in a quarterfinal; who beat 7, 9 and 10 is not written.
  const known = [match(32, 1, 2, 3), match(4, 1, 3, 5), match(2, 1, 4, 0), match(8, 4, 5), match(16, 7, 6), match(8, 9, 8), match(16, null, 10)];

  it('plays every written match and fills the rest', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const { bracket, rounds } = knownBracket(1, known, field, seededRandom(String(seed)));
      assert.equal(new Set(bracket.map(({ id }) => id)).size, 32);
      assert.deepEqual(rounds.map((round) => round.length), [16, 8, 4, 2, 1]);
      const played = rounds.flatMap((round, index) =>
        round.map(({ a, b, winner, loser_score: score }) => ({
          round: 32 / 2 ** index,
          winnerId: bracket[winner].id,
          loserId: bracket[winner === a ? b : a].id,
          score,
        })),
      );
      for (const { round, winnerId, loserId, loserScore } of known) {
        const found = played.find((entry) => entry.round === round && entry.winnerId === winnerId && entry.loserId === loserId);
        if (winnerId === null) continue;
        assert.ok(found);
        if (loserScore !== null) assert.equal(found.score, loserScore);
      }
      assert.equal(played.find((entry) => entry.loserId === 7)?.round, 8);
      assert.equal(played.find((entry) => entry.loserId === 9)?.round, 4);
      assert.equal(played.find((entry) => entry.loserId === 10)?.round, 16);
      // Winners of neighbouring matches meet next.
      rounds.slice(1).forEach((round, index) => {
        round.forEach(({ a, b }, place) => {
          assert.deepEqual([a, b], [rounds[index][place * 2].winner, rounds[index][place * 2 + 1].winner]);
        });
      });
    }
  });

  it('refuses matches that cannot all be true', () => {
    assert.throws(() => knownBracket(1, [match(2, 1, 2), match(4, 3, 4)], field, seededRandom('x')), /contradict/);
  });
});
