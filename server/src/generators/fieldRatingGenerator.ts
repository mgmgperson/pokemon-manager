import { Fields } from '../reference-data/enums/fields';
import { allPokemon } from '../reference-data/pokemon';
import { Species } from '../reference-data/enums/pokemon-species';
import { Pokemon } from '../reference-data/enums/pokemon';
import Decimal from 'decimal.js';
import { viabilityRatings } from '../reference-data/texts/viabilityDecimals';

/** Every rating column of the field_rating table. */
export const FIELD_COLUMNS = [
  'pumped_field_rating',
  'windy_field_rating',
  'corrosive_field_rating',
  'desert_field_rating',
  'cliffs_field_rating',
  'swarm_field_rating',
  'haunted_field_rating',
  'factory_field_rating',
  'infernal_field_rating',
  'watersurface_field_rating',
  'grassy_field_rating',
  'electirized_field_rating',
  'psychic_field_rating',
  'icy_field_rating',
  'draconidden_field_rating',
  'darkcavern_field_rating',
  'misty_field_rating',
  'city_field_rating',
  'mirror_field_rating',
  'concertvenue_field_rating',
  'crystalcavern_field_rating',
  'waterfall_field_rating',
  'volcanic_field_rating',
  'forest_field_rating',
  'flowergarden_field_rating',
  'swamp_field_rating',
  'bewitchedwoods_field_rating',
  'murkwatersurface_field_rating',
  'smoky_field_rating',
  'frozendimensional_field_rating',
  'valleyofwinds_field_rating',
  'losthotel_field_rating',
  'taiga_field_rating',
  'ashenbeach_field_rating',
  'underwater_field_rating',
  'starlightarena_field_rating',
  'snowymountain_field_rating',
  'bigtop_field_rating',
  'backalley_field_rating',
  'neutral_field_rating',
  'chess_field_rating',
  'deepearth_field_rating',
  'inverse_field_rating',
  'glitch_field_rating',
  'dimensional_field_rating',
  'colosseum_field_rating',
  'trickster_field_rating',
  'fantasy_field_rating',
  'rainbow_field_rating',
  'newworld_field_rating'
];

/**
 * Field averages and standard deviations across the database
 * These would typically be calculated from the entire dataset,
 * but for now we'll use placeholder values that will be calculated on init
 */
const fieldAverages: Record<string, number> = {};
const fieldStdDeviations: Record<string, number> = {};
const fieldNames = new Map<Fields | string, string>();

// Initialize field stats with default values
function initializeFieldStats() {
  // Create an array with Field enum values 1-50
  const fieldsArray = Array.from({ length: 50 }, (_, i) => i + 1) as Fields[];

  // Default values
  fieldsArray.forEach((field) => {
    const fieldName = formatFieldName(field);
    fieldAverages[fieldName] = 70;
    fieldStdDeviations[fieldName] = 10;
  });

  // Overwrite with real values
  calculateFieldStats();
}

// Calculate real field stats from viability data
function calculateFieldStats() {
  const fieldRatings: Record<string, number[]> = {};
  const fieldsArray = Array.from({ length: 50 }, (_, i) => i + 1) as Fields[];

  fieldsArray.forEach((field) => {
    const fieldName = formatFieldName(field);
    fieldRatings[fieldName] = [];
  });

  Object.values(viabilityRatings).forEach((pokemonRatings) => {
    Object.entries(pokemonRatings).forEach(([fieldId, rating]) => {
      let fieldValue: number;
      if (isNaN(Number(fieldId))) {
        fieldValue = Fields[fieldId as keyof typeof Fields] as number;
      } else {
        fieldValue = Number(fieldId);
      }

      if (fieldValue >= 1 && fieldValue <= 50) {
        const fieldName = formatFieldName(fieldValue);
        fieldRatings[fieldName].push(rating.toNumber());
      }
    });
  });

  Object.entries(fieldRatings).forEach(([field, ratings]) => {
    if (ratings.length) {
      fieldAverages[field] = calculateAverage(ratings);
      fieldStdDeviations[field] = calculateStandardDeviation(ratings);
    }
  });
}

// Initialise averages / std-devs
initializeFieldStats();

/**
 * Interface representing a Pokémon on a trainer’s roster
 */
interface TrainerPokemon {
  species_id: number;
  pokemon_id: number;
  level: number;
  is_mega?: number;
  is_gigantamax?: number;
}

/**
 * Generate field ratings for a trainer based on their team and overall ratings
 */
export function generateFieldRatings(
  pokemonTeam: TrainerPokemon[],
  trainerRating: {
    overall: number;
    typing: number;
    mixed: number;
    special: number;
  }
): Record<string, number> {
  const averageTopRatings: Record<string, number> = {};
  const stdDevFactors: Record<string, number> = {};
  const fieldSpecificRatings: Record<string, number> = {};
  const trainerFieldRatings: Record<string, number> = {};

  let fieldIndex = 0;
  const fieldsArray = Array.from({ length: 50 }, (_, i) => i + 1) as Fields[];

  const team = pokemonTeam.map((pokemon): TeamMember => {
    const form = specialForm(pokemon);
    return {
      species: pokemon.species_id,
      level: (pokemon.level || 50) / 100,
      base: viabilityNumbers(pokemon.pokemon_id),
      special: form === null ? null : viabilityNumbers(form),
    };
  });

  for (const field of fieldsArray) {
    const fieldName = formatFieldName(field);

    // Averages / std-devs / category-specific trainer multipliers
    averageTopRatings[fieldName] = calculateAverage(getTopRatings(team, field));
    const deviationFromAverage =
      averageTopRatings[fieldName] - fieldAverages[fieldName];
    stdDevFactors[fieldName] =
      deviationFromAverage / (fieldStdDeviations[fieldName] || 1);
    fieldSpecificRatings[fieldName] = getFieldSpecificRating(
      trainerRating,
      fieldIndex
    );
    fieldIndex++;
  }

  // Highest average across every field (for normalisation)
  const topRating = Math.max(...Object.values(averageTopRatings));

  // Final rating per field
  fieldsArray.forEach((field) => {
    const fieldName = formatFieldName(field);
    trainerFieldRatings[fieldName] = Math.round(
      calculateTrainerFieldRating(
        averageTopRatings[fieldName],
        fieldSpecificRatings[fieldName],
        stdDevFactors[fieldName],
        trainerRating.overall,
        topRating
      )
    );

    if (field === 40) trainerFieldRatings[fieldName] = trainerRating.overall; // Neutral
    if (field === 43)
      trainerFieldRatings[fieldName] =
        (trainerRating.special + trainerFieldRatings[fieldName]) / 2; // Inverse
  });

  return trainerFieldRatings;
}

const numbersByForm = new Map<Pokemon, readonly number[]>();

/** A form's viability on each field as plain numbers, by field id. Reading the decimals every time is slow. */
function viabilityNumbers(form: Pokemon): readonly number[] {
  let numbers = numbersByForm.get(form);
  if (!numbers) {
    const ratings = viabilityRatings[form];
    numbers = Array.from({ length: 51 }, (_, field) => ratings?.[field as Fields]?.toNumber() ?? 0);
    numbersByForm.set(form, numbers);
  }
  return numbers;
}

/** The form a Pokemon can turn into in battle, or null. */
function specialForm({ pokemon_id: id, is_mega: mega, is_gigantamax: gmax }: TrainerPokemon): Pokemon | null {
  if (mega !== 1 && gmax !== 1) return null;
  const ending = mega === 1 ? (id === Pokemon.CHARIZARD ? 'MEGA_X' : 'MEGA') : 'GMAX';
  return (Pokemon[`${Pokemon[id]}_${ending}` as keyof typeof Pokemon] as Pokemon | undefined) ?? null;
}

interface TeamMember {
  species: number;
  /** Level as a share of 100. */
  level: number;
  base: readonly number[];
  /** What it can turn into, for the ones that can. */
  special: readonly number[] | null;
}

/**
 * Ratings of the best 6 Pokémon for a single field, best first
 *
 *  1. Pick 6 different species using **base-form ratings only**.
 *  2. From every mega / G-Max the trainer can use, pick the single highest-rated one.
 *  3. If that form improves the team (either beats its own base form or the weakest
 *     current member), swap it in.  Resulting squad will contain **at most one** mega.
 */
function getTopRatings(team: readonly TeamMember[], field: Fields): number[] {
  const best: { species: number; rating: number }[] = [];
  let special: { species: number; rating: number } | null = null;
  for (const { species, level, base, special: form } of team) {
    if (form) {
      const rating = Math.max(base[field], form[field]) * level;
      if (rating > (special?.rating ?? 0)) special = { species, rating };
    }
    const rating = base[field] * level;
    const twin = best.findIndex((member) => member.species === species);
    if (twin >= 0) {
      if (best[twin].rating >= rating) continue;
      best.splice(twin, 1);
    }
    let place = best.length;
    while (place > 0 && best[place - 1].rating < rating) place--;
    if (place === 6) continue;
    best.splice(place, 0, { species, rating });
    if (best.length > 6) best.pop();
  }
  if (special) {
    const own = best.findIndex(({ species }) => species === special.species);
    const replaced = own >= 0 ? own : best.findIndex(({ rating }) => rating === best[best.length - 1].rating);
    if (special.rating > best[replaced].rating) best[replaced] = special;
  }
  return best.map(({ rating }) => rating);
}

/**
 * Translate a field enum / string to the DB column name
 */
function formatFieldName(fieldName: Fields | string): string {
  let name = fieldNames.get(fieldName);
  if (name === undefined) {
    const fieldStr = typeof fieldName === 'number' ? Fields[fieldName] : fieldName;
    name = `${fieldStr.toString().toLowerCase().replace(/_/g, '')}_field_rating`;
    fieldNames.set(fieldName, name);
  }
  return name;
}

/** Mean helper */
function calculateAverage(nums: number[]): number {
  if (!nums.length) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

/** Standard deviation helper */
function calculateStandardDeviation(nums: number[]): number {
  if (!nums.length) return 0;
  const mean = calculateAverage(nums);
  const squareDiffs = nums.map((n) => (n - mean) ** 2);
  return Math.sqrt(calculateAverage(squareDiffs));
}

/** Determine which of the trainer’s global ratings applies to a field-group */
function getFieldSpecificRating(
  trainerRating: {
    overall: number;
    typing: number;
    mixed: number;
    special: number;
  },
  fieldValue: number
): number {
  if (fieldValue >= 0 && fieldValue <= 19) return trainerRating.typing;
  if (fieldValue >= 20 && fieldValue <= 36) return trainerRating.mixed;
  if (fieldValue >= 37 && fieldValue <= 49) return trainerRating.special;
  return 0;
}

/** Combine all components into a single 0-99 score */
function calculateTrainerFieldRating(
  averageTopRating: number,
  fieldSpecificRating: number,
  stdDevFactor: number,
  overallRating: number,
  maxAverageRating: number
): number {
  const normalizedAverageTopRating = (averageTopRating / (maxAverageRating || 1)) * 99;
  const amplifiedStdDevFactor = stdDevFactor * 50;

  const fieldRating =
    normalizedAverageTopRating * 0.3 +
    fieldSpecificRating * 0.3 +
    overallRating * 0.25 +
    amplifiedStdDevFactor * 0.2;

  return Math.max(0, Math.min(fieldRating, 99));
}
