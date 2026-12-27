import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { seededRandom } from '../../generators/locationPopulationGenerator';
import { Types } from '../../reference-data/enums/types';
import { simulateBattle, type BattleEvent, type BattlePokemon } from './battle-engine';

const team = (prefix: string, powers: number[], types: Types[] = []): BattlePokemon[] =>
  powers.map((power, index) => ({ id: index + 1, name: `${prefix}${index + 1}`, power, hp: 100, types }));

const RED = team('R', [228, 209, 190, 181, 171, 162]);
const BLUE = team('B', [228, 209, 190, 181, 171, 162]);

/** How many of many battles the first team wins. */
function winShare(red: BattlePokemon[], blue: BattlePokemon[], seed: string, battles = 2000): number {
  const random = seededRandom(seed);
  let wins = 0;
  for (let index = 0; index < battles; index += 1) {
    if (simulateBattle({ teams: [red, blue], random }).winner === 0) wins += 1;
  }
  return wins / battles;
}

function assertShare(share: number, low: number, high: number): void {
  assert.ok(share > low && share < high, `won ${(100 * share).toFixed(1)}%, expected ${100 * low} to ${100 * high}%`);
}

describe('battle engine', () => {
  it('snapshot: one battle from start to finish', (t) => {
    const events: BattleEvent[] = [];
    const outcome = simulateBattle({ teams: [RED, BLUE], random: seededRandom('battle-1'), onEvent: (event) => events.push(event) });
    t.assert.snapshot({ outcome, events });
  });

  it('always has a winner, and the score matches the Pokemon left, at any team size', () => {
    const random = seededRandom('rules');
    for (let index = 0; index < 300; index += 1) {
      const size = 1 + (index % 6);
      const { winner, score, pokemon } = simulateBattle({ teams: [RED.slice(0, size), BLUE.slice(0, 6)], random });
      const loser = winner === 0 ? 1 : 0;
      const fainted = pokemon.map((side) => side.filter(({ hp }) => hp === 0).length);
      assert.deepEqual(score, [fainted[1], fainted[0]]);
      assert.equal(fainted[loser], pokemon[loser].length);
      assert.ok(fainted[winner] < pokemon[winner].length);
      for (const { hp, played } of pokemon.flat()) assert.ok(hp >= 0 && hp <= 100 && (played || hp === 100));
    }
  });

  it('favours neither side between equals, and often leaves the winner more than one Pokemon', () => {
    assertShare(winShare(RED, BLUE, 'even', 4000), 0.47, 0.53);
    const random = seededRandom('margins');
    let lastPokemon = 0;
    for (let index = 0; index < 1000; index += 1) {
      if (Math.min(...simulateBattle({ teams: [RED, BLUE], random }).score) === 5) lastPokemon += 1;
    }
    assertShare(lastPokemon / 1000, 0.2, 0.4);
  });

  it('makes a picked field a clear help without deciding the battle', () => {
    assertShare(winShare(team('R', [247, 247, 247, 247, 247, 247]), team('B', [190, 190, 190, 190, 190, 190]), 'field'), 0.85, 0.91);
  });

  it('depends on how the teams compare, not on how strong both are', () => {
    const weaker = (side: BattlePokemon[]): BattlePokemon[] => side.map((pokemon) => ({ ...pokemon, power: pokemon.power / 8 }));
    const play = (red: BattlePokemon[], blue: BattlePokemon[]) => simulateBattle({ teams: [red, blue], random: seededRandom('scale') });
    assert.deepEqual(play(RED, BLUE), play(weaker(RED), weaker(BLUE)));
  });

  it('lets types tilt a battle between equals, never decide it', () => {
    const water = team('W', [190, 190, 190, 190, 190, 190], [Types.WATER]);
    const fire = team('F', [190, 190, 190, 190, 190, 190], [Types.FIRE]);
    assertShare(winShare(water, fire, 'types'), 0.6, 0.85);
  });

  it('starts from the health each Pokemon has left', () => {
    const hurt = RED.map((pokemon) => ({ ...pokemon, hp: 80 }));
    assertShare(winShare(hurt, BLUE, 'hurt'), 0.02, 0.25);
  });

  it('gives an uneven pair the same odds from either side', () => {
    const [strong, short] = [team('S', [240, 150, 150]), team('M', [160, 160, 160, 160])];
    const share = winShare(strong, short, 'one way', 4000);
    assertShare(winShare(short, strong, 'other way', 4000), 1 - share - 0.04, 1 - share + 0.04);
  });

  it('never makes a team worse for having a stronger sixth Pokemon, however hurt', () => {
    const healthy = team('H', [200, 200, 200, 200, 200, 200]);
    const withSixth = (power: number) => [...healthy.slice(0, 5), { ...healthy[5], power, hp: 1 }];
    assert.ok(winShare(withSixth(800), healthy, 'sixth') > winShare(withSixth(200), healthy, 'sixth'));
  });

  it('sends in Pokemon that match up well, and stops at seven chosen switches', () => {
    const fire = team('F', [190], [Types.FIRE]);
    const bench = [...team('L', [60], [Types.GRASS]), ...team('W', [190], [Types.WATER]), ...team('G', [190], [Types.GRASS])];
    const random = seededRandom('switches');
    const arrivals = { W1: 0, G1: 0 };
    let most = 0;
    for (let index = 0; index < 2000; index += 1) {
      const events: BattleEvent[] = [];
      simulateBattle({ teams: [bench, fire], random, onEvent: (event) => events.push(event) });
      const second = events.filter(({ kind, side }) => side === 0 && kind !== 'faint').at(1);
      if (second?.name === 'W1' || second?.name === 'G1') arrivals[second.name] += 1;
      const chosen: BattleEvent[] = [];
      simulateBattle({ teams: [RED, BLUE], random, onEvent: (event) => event.kind === 'switch' && event.side === 0 && chosen.push(event) });
      most = Math.max(most, chosen.length);
    }
    assert.ok(arrivals.W1 > 1.1 * arrivals.G1, `${arrivals.W1} Water, ${arrivals.G1} Grass`);
    assert.equal(most, 7);
  });

  it('refuses a side that cannot battle', () => {
    for (const side of [[], [{ ...RED[0], hp: 0 }], [{ ...RED[0], power: 0 }], [{ ...RED[0], power: Number.NaN }]]) {
      assert.throws(() => simulateBattle({ teams: [side, BLUE] }), /at least one Pokemon/);
    }
  });
});
