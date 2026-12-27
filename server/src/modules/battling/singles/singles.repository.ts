import sqlite3 from 'sqlite3';
import type { RosterPokemon, TrainerBattleRatings } from '../../../engines/battling/team-picker';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { Fields } from '../../../reference-data/enums/fields';
import type { TrainerRow } from '../../../types/database';

/** The rating column for a team size: "sixes" for six Pokemon, "threes" for three. */
export type TeamSizeRating = 'sixes_rating' | 'threes_rating';

export function findBattleTrainer(
  database: sqlite3.Database,
  trainerId: number
): Promise<TrainerRow | null> {
  return queryOne<TrainerRow>(database, 'SELECT * FROM trainer WHERE id = ?', [trainerId]);
}

export function findBattlePokemon(
  database: sqlite3.Database,
  trainerId: number
): Promise<RosterPokemon[]> {
  return queryAll<RosterPokemon>(
    database,
    `SELECT id, pokemon_id, nickname, level, current_hp, current_strength, is_mega, is_gigantamax
    FROM pokemon WHERE trainer_id = ? ORDER BY id`,
    [trainerId]
  );
}

/** Latest ratings for a singles battle, or null when the trainer has none for this field. */
export async function findSinglesRatings(
  database: sqlite3.Database,
  trainerId: number,
  field: Fields,
  sizeRating: TeamSizeRating
): Promise<TrainerBattleRatings | null> {
  const column = `${Fields[field].toLowerCase().replace(/_/g, '')}_field_rating`;
  const ratings = await queryOne<{ [Key in keyof TrainerBattleRatings]: number | null }>(
    database,
    `SELECT field.${column} AS field, rating.overall_rating AS overall,
      format.singles_rating AS style, format.${sizeRating} AS size
    FROM rating
      JOIN field_rating field ON field.rating_id = rating.id
      LEFT JOIN format_rating format ON format.rating_id = rating.id
    WHERE rating.trainer_id = ?
    ORDER BY rating.year DESC, rating.id DESC
    LIMIT 1`,
    [trainerId]
  );
  return ratings?.field ? { ...ratings, field: ratings.field } : null;
}
