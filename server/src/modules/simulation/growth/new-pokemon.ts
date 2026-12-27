import { generatePokemonLevel, generatePokemonTeam, type PokemonGenerationSlot } from '../../../generators/pokemonGenerator';
import { generatePokemonDetails } from '../../../generators/pokemonSetGenerator';
import { allPokemon } from '../../../reference-data/pokemon';
import type { GeneratedPokemonInstanceInput } from '../../trainers/pokemon/pokemon.repository';
import { curve } from './typical';

/** How often a Pokemon is one of these, as common as they are today among trainers of the same overall. */
const RARE = {
  legendary: { least: 0, most: 0.1, overall: 90, spread: 3.5 },
  mega: { least: 0.0014, most: 0.1, overall: 84, spread: 2.5 },
  gmax: { least: 0.0016, most: 0.01, overall: 80, spread: 1.5 },
};
const chanceOf = ({ least, most, overall: half, spread }: (typeof RARE)['mega'], overall: number): number =>
  least + (most - least) * curve((overall - half) / spread);

function drawSlot(overall: number, random: () => number): PokemonGenerationSlot {
  let roll = random();
  const isIt = (kind: keyof typeof RARE): boolean => {
    const chance = chanceOf(RARE[kind], overall);
    roll -= chance;
    return roll < 0 && roll >= -chance;
  };
  return { rarity: isIt('legendary') ? 'legendary' : 'normal', mega: isIt('mega'), gmax: isIt('gmax') };
}

export interface NewPokemonOwner {
  id: number;
  fname: string | null;
  lname: string | null;
  birthdate: string;
  overall: number;
  /** The overall their Pokemon are trained up to, which sets the newcomer's level. */
  trained: number;
}

/**
 * A Pokemon joins a trainer: never a species they have, and usually sharing a type with one of theirs, so a Dark
 * specialist mostly finds Dark types and someone with a mixed team finds anything.
 */
export function drawNewPokemon(
  owner: NewPokemonOwner,
  team: readonly { species_id: number; pokemon_id: number }[],
  date: string,
  random: () => number,
): GeneratedPokemonInstanceInput {
  const model = team.length > 0 ? team[Math.floor(random() * team.length)].pokemon_id : null;
  const [drawn] = generatePokemonTeam(owner.overall, allPokemon.find(({ id }) => id === model)?.types, undefined, undefined, {
    teamSize: 1,
    specialSlots: [drawSlot(owner.overall, random)],
    excludedSpeciesIds: team.map(({ species_id: species }) => species),
    uniqueSpecies: true,
    defaultFormsOnly: true,
    random,
  });
  const level = generatePokemonLevel(owner.trained, random);
  const details = generatePokemonDetails({
    battleCounterMode: 'unrecorded-zero',
    trainerId: owner.id,
    trainerFirstName: owner.fname,
    trainerLastName: owner.lname,
    trainerPwtrRating: null,
    trainerBirthdate: owner.birthdate,
    speciesId: drawn.species_id,
    pokemonId: drawn.pokemon_id,
    level,
    gameDate: date,
    rosterLevels: [],
    random,
  });
  return {
    trainerId: owner.id,
    speciesId: drawn.species_id,
    pokemonId: drawn.pokemon_id,
    level,
    isMega: drawn.is_mega,
    isGigantamax: drawn.is_gigantamax,
    details: { ...details, dateMetAt: date, levelMetAt: level },
  };
}
