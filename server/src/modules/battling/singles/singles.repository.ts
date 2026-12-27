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

/** Each trainer's Pokemon, read in one go: the save has no index by trainer, so asking one at a time is slow. */
export async function findBattlePokemon(
  database: sqlite3.Database,
  trainerIds: readonly number[]
): Promise<Map<number, RosterPokemon[]>> {
  const rows = await queryAll<RosterPokemon & { trainer_id: number }>(
    database,
    `SELECT id, trainer_id, pokemon_id, nickname, level, current_hp, current_strength, is_mega, is_gigantamax
    FROM pokemon WHERE trainer_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    [JSON.stringify(trainerIds)]
  );
  const rosters = new Map<number, RosterPokemon[]>(trainerIds.map((id) => [id, []]));
  for (const { trainer_id: trainerId, ...pokemon } of rows) rosters.get(trainerId)?.push(pokemon);
  return rosters;
}

/** Latest ratings for a singles battle; trainers without any for this field are left out. */
export async function findSinglesRatings(
  database: sqlite3.Database,
  trainerIds: readonly number[],
  field: Fields,
  sizeRating: TeamSizeRating
): Promise<Map<number, TrainerBattleRatings>> {
  const column = `${Fields[field].toLowerCase().replace(/_/g, '')}_field_rating`;
  const rows = await queryAll<{ [Key in keyof TrainerBattleRatings]: number | null } & { trainer_id: number }>(
    database,
    `SELECT trainer_id, field, overall, style, size FROM (
      SELECT rating.trainer_id, field.${column} AS field, rating.overall_rating AS overall,
        format.singles_rating AS style, format.${sizeRating} AS size,
        ROW_NUMBER() OVER (PARTITION BY rating.trainer_id ORDER BY rating.year DESC, rating.id DESC) AS age
      FROM rating
        JOIN field_rating field ON field.rating_id = rating.id
        LEFT JOIN format_rating format ON format.rating_id = rating.id
      WHERE rating.trainer_id IN (SELECT value FROM json_each(?))
    ) WHERE age = 1`,
    [JSON.stringify(trainerIds)]
  );
  return new Map(
    rows.flatMap(({ trainer_id: trainerId, field: fieldRating, overall, style, size }) =>
      fieldRating ? [[trainerId, { field: fieldRating, overall, style, size }] as const] : []
    )
  );
}
