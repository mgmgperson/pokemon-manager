import sqlite3 from 'sqlite3';
import { runStatement } from '../../../infrastructure/database/sqlite';
import { FIELD_RATING_COLUMNS, FORMAT_RATING_COLUMNS, MENTAL_RATING_COLUMNS } from '../trainer/trainer.types';
import type { PopulationTrainerProposal } from './trainer-population-proposal.types';
import { addTrainerHometown, createGeneralRating, createManagementTrainer } from '../management/trainer-management.repository';
import { createGeneratedPokemonInstance } from '../pokemon/pokemon.repository';
import type { PopulationApplyResult } from './trainer-population-review.types';

/** What saving a trainer needs; the rest of a proposal is for its review. */
export type TrainerToSave = Pick<PopulationTrainerProposal,
  'key' | 'profile' | 'ratingYear' | 'generalRatings' | 'formatRatings' | 'mentalRatings' | 'fieldRatings' | 'pokemon'>;

export async function createPopulationRatingFamilies(
  database: sqlite3.Database,
  ratingId: number,
  trainer: Pick<TrainerToSave, 'formatRatings' | 'mentalRatings' | 'fieldRatings'>
): Promise<void> {
  const families = [
    { table: 'format_rating', columns: FORMAT_RATING_COLUMNS, values: trainer.formatRatings },
    { table: 'mental_rating', columns: MENTAL_RATING_COLUMNS, values: trainer.mentalRatings },
    { table: 'field_rating', columns: FIELD_RATING_COLUMNS, values: trainer.fieldRatings },
  ] as const;
  for (const family of families) {
    const values = family.values as Record<string, number>;
    await runStatement(database,
      `INSERT INTO ${family.table} (rating_id, ${family.columns.join(', ')}) VALUES (?, ${family.columns.map(() => '?').join(', ')})`,
      [ratingId, ...family.columns.map((column) => values[column])]);
  }
}

// The caller owns the transaction, for either the existing regional batch or an entire worldwide tier.
export async function createPopulationTrainers(database: sqlite3.Database, trainers: readonly TrainerToSave[]): Promise<PopulationApplyResult['created']> {
  const created: PopulationApplyResult['created'] = [];
  for (const trainer of trainers) {
    const trainerId = (await createManagementTrainer(database, trainer.profile)).lastInsertId;
    await addTrainerHometown(database, trainerId, trainer.profile.hometownCityId!);
    const ratingId = (await createGeneralRating(database, trainerId, trainer.ratingYear, trainer.generalRatings)).lastInsertId;
    await createPopulationRatingFamilies(database, ratingId, trainer);
    const pokemonIds: number[] = [];
    for (const member of trainer.pokemon) pokemonIds.push((await createGeneratedPokemonInstance(database, {
      trainerId, speciesId: member.speciesId, pokemonId: member.pokemonId, level: member.level,
      isMega: member.isMega, isGigantamax: member.isGigantamax, details: { ...member.details, otId: trainerId },
    })).lastInsertId);
    created.push({ key: trainer.key, trainerId, ratingId, pokemonIds });
  }
  return created;
}
