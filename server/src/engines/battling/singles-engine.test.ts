import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { seededRandom } from '../../generators/locationPopulationGenerator';
import type { PokemonRow } from '../../types/database';
import { simulateSingles6v6Battle, type SinglesBattleInput } from './singles-engine';
import type { SelectedPokemon } from './team-picker';

/** A team member; the engine reads only the nickname and current HP of a Pokemon row. */
function member(nickname: string, adv: number, hp = 100): SelectedPokemon {
  const poke = { nickname, current_hp: hp } as unknown as PokemonRow;
  return { poke, adv, suffix: '' };
}

const team = (prefix: string, advantages: number[]): SelectedPokemon[] =>
  advantages.map((adv, index) => member(`${prefix}${String(index + 1)}`, adv));

const battle = (seed: string, overrides: Partial<SinglesBattleInput> = {}) =>
  simulateSingles6v6Battle({
    trainer1Name: 'Red',
    trainer2Name: 'Blue',
    trainer1Team: team('R', [120, 110, 100, 95, 90, 85]),
    trainer2Team: team('B', [118, 108, 102, 96, 88, 84]),
    random: seededRandom(seed),
    ...overrides,
  });

describe('singles battle engine', () => {
  for (const seed of ['battle-1', 'battle-2', 'battle-3']) {
    it(`snapshot: ${seed}`, (t) => {
      t.assert.snapshot(battle(seed));
    });
  }

  it('gives the same battle for the same seed', () => {
    assert.deepEqual(battle('repeat'), battle('repeat'));
  });

  it('always ends with a winner or a draw, and the winner has a Pokemon standing', () => {
    for (let index = 0; index < 200; index += 1) {
      const result = battle(`rules-${String(index)}`);
      assert.ok(['Red', 'Blue', 'Draw'].includes(result.winner));
      const last = result.log.at(-1) ?? '';
      if (result.winner !== 'Draw') assert.match(last, new RegExp(`${result.winner} wins!$`));
    }
  });

  it('makes a picked field a clear help without deciding the battle', () => {
    let wins = 0;
    for (let index = 0; index < 400; index += 1) {
      const result = battle(`field-${String(index)}`, {
        trainer1Team: team('R', [247, 247, 247, 247, 247, 247]),
        trainer2Team: team('B', [190, 190, 190, 190, 190, 190]),
      });
      if (result.winner === 'Red') wins += 1;
    }
    assert.ok(wins > 280 && wins < 360, `favoured team won ${String(wins)} of 400`);
  });

  it('leaves the winner with more than one Pokemon in many title-strength battles', () => {
    let lastPokemonWins = 0;
    for (let index = 0; index < 400; index += 1) {
      const { log, winner } = battle(`margin-${String(index)}`, {
        trainer1Team: team('R', [228, 209, 190, 181, 171, 162]),
        trainer2Team: team('B', [228, 209, 190, 181, 171, 162]),
      });
      const lost = log.filter((line) => line.startsWith(`${winner}'s `) && line.endsWith('fainted!'));
      if (lost.length === 5) lastPokemonWins += 1;
    }
    assert.ok(lastPokemonWins > 80 && lastPokemonWins < 240, `${String(lastPokemonWins)} of 400 ended 6-5`);
  });

  it('lets a much stronger team win most battles', () => {
    let wins = 0;
    for (let index = 0; index < 200; index += 1) {
      const result = battle(`strength-${String(index)}`, {
        trainer1Team: team('R', [200, 190, 180, 170, 160, 150]),
        trainer2Team: team('B', [60, 55, 50, 45, 40, 35]),
      });
      if (result.winner === 'Red') wins += 1;
    }
    assert.ok(wins > 150, `stronger team won ${String(wins)} of 200`);
  });
});
