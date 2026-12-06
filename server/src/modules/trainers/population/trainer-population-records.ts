import { calculatePokemonStats } from '../../../generators/pokemonSetGenerator';
import { generateFieldRatings } from '../../../generators/fieldRatingGenerator';
import { generateFormatRatingsFixed } from '../../../generators/formatRatingGenerator';
import { generateMentalRatings } from '../../../generators/mentalRatingGenerator';
import { allSpecies } from '../../../reference-data/pokemon-species';
import { FORMAT_RATING_COLUMNS, MENTAL_RATING_COLUMNS } from '../trainer/trainer.types';
import type { PopulationTrainerProposal } from './trainer-population-proposal.types';
import { PopulationPlanningError, orderedPopulationJson } from './trainer-population.validation';

function familyValues<Column extends string>(source: object, columns: readonly Column[]): Record<Column, number> {
  const values = source as Record<string, number>;
  return Object.fromEntries(columns.map((column) => [column, values[column]])) as Record<Column, number>;
}

export function populationSpecialCounts(trainer: PopulationTrainerProposal): PopulationTrainerProposal['specialOwnership'] {
  return {
    legendary: trainer.pokemon.filter((member) => allSpecies.find((species) => species.id === member.speciesId)!.isLegendary).length,
    mythical: trainer.pokemon.filter((member) => allSpecies.find((species) => species.id === member.speciesId)!.isMythical).length,
    mega: trainer.pokemon.filter((member) => member.isMega).length,
    gmax: trainer.pokemon.filter((member) => member.isGigantamax).length,
  };
}

export function refreshPopulationTrainerRatings(trainer: PopulationTrainerProposal, refreshRatings: boolean, changes: string[]): void {
  const general = trainer.generalRatings;
  const basis = trainer.ratingBasis ?? { ...general, overallRating: trainer.fieldRatings.neutral_field_rating };
  if (basis.overallRating !== general.overallRating) {
    if (!refreshRatings) throw new PopulationPlanningError(409, 'Ability edits need a new review before application');
    trainer.formatRatings = familyValues(generateFormatRatingsFixed(general.overallRating, 0, 0), FORMAT_RATING_COLUMNS);
    trainer.mentalRatings = familyValues(generateMentalRatings(general.overallRating), MENTAL_RATING_COLUMNS);
    changes.push(`${trainer.key}: format and mental ratings refreshed for overall ${basis.overallRating} → ${general.overallRating}`);
  }
  trainer.ratingBasis = { ...general };
  for (let index = 0; index < trainer.pokemon.length; index += 1) {
    const member = trainer.pokemon[index];
    const stats = calculatePokemonStats(member.pokemonId, member.level, member.details);
    if (Object.entries(stats).some(([key, stat]) => member.details[key as keyof typeof stats] !== stat)) {
      changes.push(`${trainer.key}: Pokemon ${index + 1} stats recalculated from form, level, nature, IVs and EVs`);
    }
    Object.assign(member.details, stats);
  }
  const fieldRatings = generateFieldRatings(trainer.pokemon.map((member) => ({ species_id: member.speciesId,
    pokemon_id: member.pokemonId, level: member.level, is_mega: Number(member.isMega), is_gigantamax: Number(member.isGigantamax) })),
  { overall: general.overallRating, typing: general.typingRating, mixed: general.mixedRating, special: general.specialRating });
  if (orderedPopulationJson(fieldRatings) !== orderedPopulationJson(trainer.fieldRatings)) changes.push(`${trainer.key}: field ratings recalculated from the reviewed roster and general ratings`);
  trainer.fieldRatings = fieldRatings as PopulationTrainerProposal['fieldRatings'];
}
