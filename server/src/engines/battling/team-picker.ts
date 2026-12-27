import type { Decimal } from 'decimal.js';
import { Fields } from '../../reference-data/enums/fields';
import { Pokemon } from '../../reference-data/enums/pokemon';
import type { Species } from '../../reference-data/enums/pokemon-species';
import type { Types } from '../../reference-data/enums/types';
import { allPokemon, initPokemon } from '../../reference-data/pokemon';
import { allSpecies, initSpecies } from '../../reference-data/pokemon-species';
import { viabilityRatings } from '../../reference-data/texts/viabilityDecimals';
import type { PokemonRow } from '../../types/database';
import type { BattlePokemon } from './battle-engine';

export interface BattleRules {
  teamSize: number;
  /** How many Legendary and Mythical Pokemon a team may bring. */
  legendaryLimit: number;
}

/** A trainer's ratings for one battle; null where the save has none. */
export interface TrainerBattleRatings {
  field: number;
  overall: number | null;
  /** How good they are at this kind of battle, such as singles. */
  style: number | null;
  /** How good they are with teams of this size, such as six. */
  size: number | null;
}

export type RosterPokemon = Pick<
  PokemonRow,
  'id' | 'pokemon_id' | 'nickname' | 'level' | 'current_hp' | 'current_strength' | 'is_mega' | 'is_gigantamax'
>;

export interface TeamRequest {
  roster: readonly RosterPokemon[];
  field: Fields;
  trainerRating: number;
  rules: BattleRules;
}

interface Form {
  species: Species;
  types: readonly Types[];
  legendary: boolean;
  viability: Record<Fields, Decimal>;
}

interface Candidate {
  species: Species;
  legendary: boolean;
  base: BattlePokemon;
  /** Its Mega or Gigantamax form on this field, when it has one. */
  special: BattlePokemon | null;
}

/** Charizard and Mewtwo have two Megas. The save does not say which, so they use the better one for the field. */
const SPECIAL_FORMS = [
  { key: 'is_mega', ending: 'MEGA', suffix: ' (Mega)' },
  { key: 'is_mega', ending: 'MEGA_X', suffix: ' (Mega X)' },
  { key: 'is_mega', ending: 'MEGA_Y', suffix: ' (Mega Y)' },
  { key: 'is_gigantamax', ending: 'GMAX', suffix: ' (GMax)' },
] as const;

/**
 * Levels above 100 count for less and less, so one very high level cannot carry a team:
 * 125 fights like 123, 150 like 144 and 250 like 202.
 */
const HIGH_LEVEL_FADE = 180;
const battleLevel = (level: number): number =>
  level <= 100 ? level : 100 + HIGH_LEVEL_FADE * (1 - Math.exp((100 - level) / HIGH_LEVEL_FADE));

initPokemon();
initSpecies();
const legendarySpecies = new Set(
  allSpecies.filter((species) => species.isLegendary || species.isMythical).map((species) => species.id),
);
const formsByName = new Map<string, Form>(
  allPokemon.map(({ id, types, species }) => [
    Pokemon[id],
    { species, types, legendary: legendarySpecies.has(species), viability: viabilityRatings[id] },
  ]),
);

export function fieldIdForName(fieldName: string): Fields | null {
  const fieldId = Fields[fieldName.toUpperCase() as keyof typeof Fields] as Fields | undefined;
  return typeof fieldId === 'number' ? fieldId : null;
}

/** The field rating, moved by how much better or worse than usual the trainer is in this format. */
export function trainerBattleRating({ field, overall, style, size }: TrainerBattleRatings): number {
  if (!overall || !style || !size) return field;
  return (field * (style + size)) / 2 / overall;
}

function toCandidate(pokemon: RosterPokemon, { field, trainerRating }: TeamRequest): Candidate | null {
  const species = Pokemon[pokemon.pokemon_id ?? 0] as string | undefined;
  const baseForm = formsByName.get(species ?? '');
  const hp = Math.min(100, pokemon.current_hp ?? 100);
  if (!species || !baseForm || hp <= 0) return null;

  const condition = ((pokemon.current_strength ?? 100) / 100) * (battleLevel(pokemon.level ?? 1) / 100);
  const inForm = ({ types, viability }: Form, suffix: string): BattlePokemon => ({
    id: pokemon.id,
    name: `${pokemon.nickname ?? species}${suffix}`,
    power: viability[field].toNumber() * (trainerRating / 100) * condition,
    hp,
    types,
  });
  const base = inForm(baseForm, '');
  if (base.power <= 0) return null;

  const special = SPECIAL_FORMS.filter(({ key }) => pokemon[key])
    .flatMap(({ ending, suffix }) => {
      const form = formsByName.get(`${species}_${ending}`);
      return form ? [inForm(form, suffix)] : [];
    })
    .reduce<BattlePokemon | null>((best, form) => (best && best.power >= form.power ? best : form), null);
  return { species: baseForm.species, legendary: baseForm.legendary, base, special };
}

/** What a Pokemon is worth to the team. Health counts twice, because battles soften gaps in strength but not in health. */
const worth = ({ power, hp }: BattlePokemon): number => power * hp ** 2;

function strongestTeam(candidates: readonly Candidate[], rules: BattleRules, transformed: Candidate | null): BattlePokemon[] {
  const team: BattlePokemon[] = [];
  const chosen = new Set<Species>();
  let legendaries = 0;
  const ranked = candidates
    .map((candidate) => ({
      species: candidate.species,
      legendary: candidate.legendary,
      pokemon: (candidate === transformed ? candidate.special : null) ?? candidate.base,
    }))
    .sort((left, right) => worth(right.pokemon) - worth(left.pokemon));
  for (const { species, legendary, pokemon } of ranked) {
    if (team.length === rules.teamSize) break;
    if (chosen.has(species)) continue;
    if (legendary && legendaries >= rules.legendaryLimit) continue;
    if (legendary) legendaries += 1;
    chosen.add(species);
    team.push(pokemon);
  }
  return team;
}

/**
 * The strongest team the rules allow on a field, best first; shorter when the trainer lacks enough
 * Pokemon. No species appears twice, whatever its form, and only one Pokemon may use a Mega or
 * Gigantamax form. Gigantamax works like a Mega Stone here: nobody turns giant (Dynamax).
 */
export function pickTeam(request: TeamRequest): BattlePokemon[] {
  const candidates = request.roster.flatMap((pokemon) => toCandidate(pokemon, request) ?? []);
  const teamWorth = (team: readonly BattlePokemon[]): number => team.reduce((total, pokemon) => total + worth(pokemon), 0);
  return candidates
    .filter(({ special }) => special !== null)
    .map((transformed) => strongestTeam(candidates, request.rules, transformed))
    .reduce((best, team) => (teamWorth(team) > teamWorth(best) ? team : best), strongestTeam(candidates, request.rules, null));
}
