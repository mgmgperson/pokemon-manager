import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Fields } from '../../reference-data/enums/fields';
import { Pokemon } from '../../reference-data/enums/pokemon';
import { Types } from '../../reference-data/enums/types';
import { pickTeam, trainerBattleRating, type BattleRules, type RosterPokemon } from './team-picker';
import { typeMatchup } from './type-matchup';

const OPEN: BattleRules = { teamSize: 6, legendaryLimit: 6 };

const owned = (id: Pokemon, changes: Partial<RosterPokemon> = {}): RosterPokemon => ({
  id,
  pokemon_id: id,
  nickname: Pokemon[id],
  level: 80,
  current_hp: 100,
  current_strength: 100,
  is_mega: false,
  is_gigantamax: false,
  ...changes,
});

const pick = (roster: RosterPokemon[], rules: Partial<BattleRules> = {}): string[] =>
  pickTeam({ roster, field: Fields.NEUTRAL, trainerRating: 90, rules: { ...OPEN, ...rules } }).map(({ name }) => name);

const REGULARS = [Pokemon.PIKACHU, Pokemon.SNORLAX, Pokemon.LAPRAS, Pokemon.GENGAR, Pokemon.ALAKAZAM, Pokemon.ARCANINE].map((id) =>
  owned(id),
);

describe('team picker', () => {
  it('brings the strongest Pokemon first, up to the team size', () => {
    const roster = [...REGULARS, owned(Pokemon.DRAGONITE, { level: 100 }), owned(Pokemon.CATERPIE, { level: 5 })];
    const names = pick(roster);
    assert.equal(names[0], 'DRAGONITE');
    assert.equal(names.length, 6);
    assert.ok(!names.includes('CATERPIE'));
    assert.equal(pick(roster, { teamSize: 3 }).length, 3);
    assert.equal(pick(roster.slice(0, 2)).length, 2);
  });

  it('keeps to the Legendary limit, Mythical Pokemon included', () => {
    const strong = { level: 100 };
    const roster = [...REGULARS, owned(Pokemon.MEWTWO, strong), owned(Pokemon.LUGIA, strong), owned(Pokemon.MEW, strong)];
    const legends = (limit: number) =>
      pick(roster, { legendaryLimit: limit }).filter((name) => ['MEWTWO', 'LUGIA', 'MEW'].includes(name)).length;
    assert.deepEqual([0, 2, 6].map(legends), [0, 2, 3]);
  });

  it('lets one Pokemon a team use a Mega or Gigantamax form, never a barred Legendary', () => {
    const mega = { is_mega: true };
    const roster = [
      owned(Pokemon.GENGAR, mega),
      owned(Pokemon.ALAKAZAM, mega),
      owned(Pokemon.SNORLAX, { is_gigantamax: true }),
    ];
    assert.equal(pick(roster).filter((name) => name.includes('(')).length, 1);
    assert.match(pick([owned(Pokemon.CHARIZARD, mega)])[0], /\(Mega [XY]\)$/);
    assert.deepEqual(pick([roster[2]]), ['SNORLAX (GMax)']);
    const legend = owned(Pokemon.LATIOS, { ...mega, level: 100 });
    assert.deepEqual(pick([legend, owned(Pokemon.GENGAR, mega)], { legendaryLimit: 0 }), ['GENGAR (Mega)']);
  });

  it('never brings two of the same species, in any form', () => {
    const roster = [owned(Pokemon.NINETALES), owned(Pokemon.NINETALES, { id: 9001, level: 70 }), owned(Pokemon.NINETALES_ALOLA), owned(Pokemon.PIKACHU)];
    assert.equal(pick(roster).length, 2);
  });

  it('rests hurt Pokemon and never sends a fainted one', () => {
    const roster = [owned(Pokemon.DRAGONITE, { current_hp: 10 }), owned(Pokemon.GENGAR, { current_hp: 0 }), owned(Pokemon.PIKACHU)];
    assert.deepEqual(pick(roster), ['PIKACHU', 'DRAGONITE']);
    assert.deepEqual(pick([owned(Pokemon.DRAGONITE, { current_strength: 20 }), owned(Pokemon.PIKACHU)]), ['PIKACHU', 'DRAGONITE']);
  });

  it('counts levels above 100 for less and less', () => {
    const power = (level: number) =>
      pickTeam({ roster: [owned(Pokemon.PIKACHU, { level })], field: Fields.NEUTRAL, trainerRating: 90, rules: OPEN })[0].power;
    const gains = [100, 150, 200, 250].map((level) => power(level) / power(100));
    assert.ok(gains[1] > 1.4 && gains[1] < 1.5 && gains[3] > 1.95 && gains[3] < 2.1, gains.join(', '));
    assert.ok(gains[1] - gains[0] > gains[2] - gains[1] && gains[2] - gains[1] > gains[3] - gains[2]);
  });

  it('moves the field rating by the trainer\'s format ratings', () => {
    assert.equal(trainerBattleRating({ field: 80, overall: 80, style: 84, size: 84 }), 84);
    assert.equal(trainerBattleRating({ field: 80, overall: 80, style: 84, size: 76 }), 80);
    assert.equal(trainerBattleRating({ field: 80, overall: 80, style: null, size: null }), 80);
  });
});

describe('type matchups', () => {
  it('follows the type chart, using the attacker\'s better type', () => {
    const better = (attacker: Types[], defender: Types[]) => Math.sign(typeMatchup(attacker, defender) - 1);
    assert.equal(better([Types.WATER], [Types.FIRE]), 1);
    assert.equal(better([Types.NORMAL, Types.WATER], [Types.FIRE]), 1);
    assert.equal(better([Types.PSYCHIC], [Types.DARK]), -1);
    assert.equal(better([Types.BUG], [Types.FIGHTING]), -1);
    assert.equal(better([Types.STEEL], [Types.FIGHTING]), 0);
    assert.ok(typeMatchup([Types.GRASS], [Types.WATER, Types.GROUND]) > typeMatchup([Types.GRASS], [Types.WATER]));
  });
});
