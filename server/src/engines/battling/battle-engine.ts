import type { Types } from '../../reference-data/enums/types';
import { typeMatchup } from './type-matchup';

/** 0 is the first team given, 1 the second. */
export type BattleSide = 0 | 1;

export interface BattlePokemon {
  id: number;
  name: string;
  /** Strength in this battle. Only its size against the other Pokemon in the battle matters. */
  power: number;
  /** Health left, above 0 and up to 100. */
  hp: number;
  types: readonly Types[];
}

export interface PokemonOutcome {
  id: number;
  /** Health left, a whole number; 0 means it fainted. */
  hp: number;
  knockouts: number;
  /** False when it never left its ball. */
  played: boolean;
}

export interface BattleOutcome {
  winner: BattleSide;
  /** Knockouts by each side. */
  score: [number, number];
  /** Each side's Pokemon, in the order given. */
  pokemon: [PokemonOutcome[], PokemonOutcome[]];
}

export type BattleEvent =
  | { kind: 'lead' | 'switch' | 'replacement'; side: BattleSide; name: string }
  | { kind: 'faint'; side: BattleSide; name: string; by: string; id: number; byId: number };

export interface BattleInput {
  teams: readonly [readonly BattlePokemon[], readonly BattlePokemon[]];
  /** Random source in [0, 1); defaults to Math.random. Pass a seeded one for a repeatable battle. */
  random?: () => number;
  /** Told about each event as it happens, for a battle log. */
  onEvent?: (event: BattleEvent) => void;
}

interface Fighter {
  pokemon: BattlePokemon;
  hp: number;
  /** Strength against its own team's average, which is 1. */
  standing: number;
  /** Strength against the other team. */
  force: number;
  knockouts: number;
  played: boolean;
}

/**
 * How much of the gap between two teams counts: the ratio of their average strength is raised to
 * this power. Lower makes battles closer. Chosen so favourites win about as often as PWTR expects.
 */
const TEAM_GAP_EXPONENT = 0.5;
/** The most health one strike takes between equal Pokemon, so about ten strikes make a knockout. */
const FULL_STRIKE = 20;
/** Added to the chance of switching out each turn: by a Pokemon with no health left, and by one with no strength here. */
const SWITCH_WHEN_HURT = 0.25;
const SWITCH_WHEN_OUTMATCHED = 0.25;
/** Switches each trainer may choose to make in a battle. Replacing a fainted Pokemon is not one. */
const SWITCH_LIMIT = 7;

const otherSide = (side: BattleSide): BattleSide => (side === 0 ? 1 : 0);

/** Weighed by health, so a strong Pokemon about to faint does not make its healthy team look weaker. */
const averagePower = (team: readonly BattlePokemon[]): number =>
  team.reduce((total, { power, hp }) => total + power * hp, 0) / team.reduce((total, { hp }) => total + hp, 0);

function checkTeam(team: readonly BattlePokemon[]): void {
  const usable = team.every(({ power, hp }) => Number.isFinite(power) && power > 0 && hp > 0 && hp <= 100);
  if (team.length === 0 || !usable) {
    throw new Error('Each side of a battle needs at least one Pokemon, all with strength and health');
  }
}

function prepare(team: readonly BattlePokemon[], opponents: readonly BattlePokemon[]): Fighter[] {
  const average = averagePower(team);
  // Half the gap raises the stronger side and half lowers the weaker one.
  const edge = (average / averagePower(opponents)) ** (TEAM_GAP_EXPONENT / 2);
  return team.map((pokemon) => {
    const standing = pokemon.power / average;
    return { pokemon, hp: pokemon.hp, standing, force: standing * edge, knockouts: 0, played: false };
  });
}

function weightedPick(
  fighters: readonly Fighter[],
  weight: (fighter: Fighter) => number,
  random: () => number,
): Fighter | null {
  const weights = fighters.map(weight);
  let target = random() * weights.reduce((total, value) => total + value, 0);
  for (const [index, fighter] of fighters.entries()) {
    target -= weights[index];
    if (target < 0) return fighter;
  }
  return fighters.at(-1) ?? null;
}

const matchup = (attacker: Fighter, defender: Fighter): number =>
  typeMatchup(attacker.pokemon.types, defender.pokemon.types);

/** Healthier, stronger and better matched Pokemon are likelier to come in. */
const pickNext = (team: readonly Fighter[], active: Fighter, foe: Fighter, random: () => number): Fighter | null =>
  weightedPick(
    team.filter((fighter) => fighter.hp > 0 && fighter !== active),
    (fighter) => (fighter.hp / 100 + fighter.standing) * matchup(fighter, foe) ** 2,
    random,
  );

function switchChance(active: Fighter, foe: Fighter): number {
  const hurt = 1 - active.hp / 100;
  const outmatched = Math.max(0, 1 - active.standing * matchup(active, foe));
  return SWITCH_WHEN_HURT * hurt + SWITCH_WHEN_OUTMATCHED * outmatched;
}

const outcomeOf = ({ pokemon, hp, knockouts, played }: Fighter): PokemonOutcome => ({
  id: pokemon.id,
  hp: Math.ceil(hp),
  knockouts,
  played,
});

const knockoutsBy = (team: readonly Fighter[]): number => team.reduce((total, { knockouts }) => total + knockouts, 0);

/**
 * Plays one singles battle to the last Pokemon, so there is always a winner.
 * Each turn both sides may switch, then strike in random order; whoever faints first cannot strike back.
 */
export function simulateBattle({ teams, random = Math.random, onEvent }: BattleInput): BattleOutcome {
  teams.forEach(checkTeam);
  const sides = [prepare(teams[0], teams[1]), prepare(teams[1], teams[0])] as const;

  const enter = (kind: 'lead' | 'switch' | 'replacement', side: BattleSide, fighter: Fighter): Fighter => {
    fighter.played = true;
    onEvent?.({ kind, side, name: fighter.pokemon.name });
    return fighter;
  };
  // Trainers keep their best back, so weaker Pokemon usually lead.
  const lead = (side: BattleSide): Fighter =>
    enter('lead', side, weightedPick(sides[side], ({ standing }) => 1 / standing, random) ?? sides[side][0]);
  const active: [Fighter, Fighter] = [lead(0), lead(1)];

  const switches: [number, number] = [0, 0];
  const considerSwitch = (side: BattleSide, foe: Fighter): void => {
    if (switches[side] === SWITCH_LIMIT || random() >= switchChance(active[side], foe)) return;
    const next = pickNext(sides[side], active[side], foe, random);
    if (!next) return;
    switches[side] += 1;
    active[side] = enter('switch', side, next);
  };

  /** True when the strike made its target faint. */
  const strike = (side: BattleSide): boolean => {
    const attacker = active[side];
    const target = active[otherSide(side)];
    target.hp = Math.max(0, target.hp - random() * FULL_STRIKE * attacker.force * matchup(attacker, target));
    if (target.hp > 0) return false;
    attacker.knockouts += 1;
    onEvent?.({ kind: 'faint', side: otherSide(side), name: target.pokemon.name, by: attacker.pokemon.name, id: target.pokemon.id, byId: attacker.pokemon.id });
    return true;
  };

  // Every strike takes health and nothing restores it, so this always ends.
  for (;;) {
    const [first, second] = active;
    considerSwitch(0, second);
    considerSwitch(1, first);

    const opener: BattleSide = random() < 0.5 ? 0 : 1;
    const striker = [opener, otherSide(opener)].find(strike);
    if (striker === undefined) continue;

    const beaten = otherSide(striker);
    const next = pickNext(sides[beaten], active[beaten], active[striker], random);
    if (!next) {
      return {
        winner: striker,
        score: [knockoutsBy(sides[0]), knockoutsBy(sides[1])],
        pokemon: [sides[0].map(outcomeOf), sides[1].map(outcomeOf)],
      };
    }
    active[beaten] = enter('replacement', beaten, next);
  }
}
