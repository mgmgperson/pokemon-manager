import type sqlite3 from 'sqlite3';
import { FIELD_COLUMNS } from '../../../generators/fieldRatingGenerator';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';

export const GENERAL_COLUMNS = ['overall_rating', 'typing_rating', 'mixed_rating', 'special_rating'] as const;
const FORMAT_COLUMNS = [
  'singles_rating', 'doubles_rating', 'tag_battle_rating', 'battle_factory_rating',
  'rotation_rating', 'sixes_rating', 'threes_rating', 'twos_rating',
];
const MENTAL_COLUMNS = [
  'planning_rating', 'risk_rating', 'prediction_rating', 'clutch_rating', 'consistency_rating', 'motivation_rating',
  'pokemon_knowledge_rating', 'trainer_knowledge_rating', 'training_rating', 'conditioning_rating', 'determination_rating',
  'facilities_rating', 'attack_rating', 'defense_rating', 'speed_rating', 'gimmick_rating',
];

/** One table's ratings for one trainer: its row and what each column says. */
export interface RatingRow {
  id: number;
  trainer_id: number;
  ratings: Record<string, number | null>;
}

/** The tables holding a trainer's ratings; each has one row for the latest year. */
export const RATING_TABLES = {
  rating: { columns: GENERAL_COLUMNS, join: '' },
  format_rating: { columns: FORMAT_COLUMNS, join: 'JOIN format_rating part ON part.rating_id = latest.id' },
  mental_rating: { columns: MENTAL_COLUMNS, join: 'JOIN mental_rating part ON part.rating_id = latest.id' },
  field_rating: { columns: FIELD_COLUMNS, join: 'JOIN field_rating part ON part.rating_id = latest.id' },
} as const;
export type RatingTable = keyof typeof RATING_TABLES;

export async function findRatingRows(database: sqlite3.Database, table: RatingTable, trainerIds: readonly number[]): Promise<RatingRow[]> {
  const { columns, join } = RATING_TABLES[table];
  const source = join ? 'part' : 'latest';
  const selected = columns.map((column) => `${source}.${column}`).join(', ');
  const rows = await queryAll<{ id: number; trainer_id: number } & Record<string, number | null>>(
    database,
    `SELECT ${source}.id AS id, latest.trainer_id, ${selected}
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY trainer_id ORDER BY year DESC, id DESC) AS age FROM rating) latest ${join}
    WHERE latest.age = 1 AND latest.trainer_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(trainerIds)],
  );
  return rows.map(({ id, trainer_id: trainerId, ...ratings }) => ({ id, trainer_id: trainerId, ratings }));
}

export async function saveRatingRows(database: sqlite3.Database, table: RatingTable, rows: readonly RatingRow[]): Promise<void> {
  const assignments = RATING_TABLES[table].columns.map((column) => `${column} = moved.value ->> '$.ratings.${column}'`).join(', ');
  await runStatement(
    database,
    `UPDATE ${table} SET ${assignments}
    FROM json_each(?) moved WHERE ${table}.id = moved.value ->> 'id'`,
    [JSON.stringify(rows)],
  );
}

export interface GrowingPokemon {
  id: number;
  trainer_id: number;
  species_id: number;
  pokemon_id: number;
  level: number;
  level_met_at: number | null;
  date_met_at: string | null;
  is_mega: number;
  is_gigantamax: number;
  nature_id: number;
  iv_hp: number;
  iv_attack: number;
  iv_defense: number;
  iv_special_attack: number;
  iv_special_defense: number;
  iv_speed: number;
  ev_hp: number;
  ev_attack: number;
  ev_defense: number;
  ev_special_attack: number;
  ev_special_defense: number;
  ev_speed: number;
}

/** Each trainer's Pokemon. */
export async function findTeams(database: sqlite3.Database, trainerIds: readonly number[]): Promise<Map<number, GrowingPokemon[]>> {
  const pokemon = await queryAll<GrowingPokemon>(
    database,
    `SELECT id, trainer_id, species_id, pokemon_id, level, level_met_at, date_met_at, is_mega, is_gigantamax, nature_id,
      iv_hp, iv_attack, iv_defense, iv_special_attack, iv_special_defense, iv_speed,
      ev_hp, ev_attack, ev_defense, ev_special_attack, ev_special_defense, ev_speed
    FROM pokemon WHERE trainer_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    [JSON.stringify(trainerIds)],
  );
  return Map.groupBy(pokemon, ({ trainer_id: id }) => id);
}

export interface PokemonLevel {
  id: number;
  level: number;
  hp: number;
  attack: number;
  defense: number;
  specialAttack: number;
  specialDefense: number;
  speed: number;
}

export async function savePokemonLevels(database: sqlite3.Database, pokemon: readonly PokemonLevel[]): Promise<void> {
  await runStatement(
    database,
    `UPDATE pokemon SET level = moved.value ->> 'level', hp = moved.value ->> 'hp', attack = moved.value ->> 'attack',
      defense = moved.value ->> 'defense', special_attack = moved.value ->> 'specialAttack',
      special_defense = moved.value ->> 'specialDefense', speed = moved.value ->> 'speed'
    FROM json_each(?) moved WHERE pokemon.id = moved.value ->> 'id'`,
    [JSON.stringify(pokemon)],
  );
}

export interface GrowingTrainer {
  id: number;
  fname: string | null;
  lname: string | null;
  birthdate: string;
  /** As the save shows it, a whole number. */
  overall: number;
  roster: number;
  /** Null until their first month. */
  exact_overall: number | null;
  growth_luck: number | null;
  pokemon_overall: number | null;
  above_best: string | null;
}

/** What growth needs to remember from month to month, kept beside the matches played and form. */
const GROWTH_COLUMNS = { exact_overall: 'REAL', growth_luck: 'REAL', pokemon_overall: 'REAL', above_best: 'TEXT' };

/** Adds growth's columns to a save that has only played days so far. */
export async function prepareGrowth(database: sqlite3.Database): Promise<void> {
  const columns = new Set((await queryAll<{ name: string }>(database, 'PRAGMA table_info(trainer_progress)')).map(({ name }) => name));
  for (const [name, type] of Object.entries(GROWTH_COLUMNS))
    if (!columns.has(name)) await runStatement(database, `ALTER TABLE trainer_progress ADD COLUMN ${name} ${type}`);
}

export const findGrowingTrainers = (database: sqlite3.Database): Promise<GrowingTrainer[]> =>
  queryAll(
    database,
    `SELECT trainer.id, trainer.fname, trainer.lname, trainer.birthdate, latest.overall_rating AS overall, COALESCE(owned.roster, 0) AS roster,
      progress.exact_overall, progress.growth_luck, progress.pokemon_overall, progress.above_best
    FROM trainer JOIN (
      SELECT trainer_id, overall_rating, ROW_NUMBER() OVER (PARTITION BY trainer_id ORDER BY year DESC, id DESC) AS age FROM rating
    ) latest ON latest.trainer_id = trainer.id AND latest.age = 1 AND latest.overall_rating IS NOT NULL
    LEFT JOIN (SELECT trainer_id, COUNT(*) AS roster FROM pokemon GROUP BY trainer_id) owned ON owned.trainer_id = trainer.id
    LEFT JOIN trainer_progress progress ON progress.trainer_id = trainer.id
    WHERE trainer.active_status = 1 AND trainer.birthdate IS NOT NULL
    ORDER BY trainer.id`,
  );

export type GrowthRecord = Pick<GrowingTrainer, 'id' | 'exact_overall' | 'growth_luck' | 'pokemon_overall' | 'above_best'>;

export async function saveGrowth(database: sqlite3.Database, records: readonly GrowthRecord[]): Promise<void> {
  const columns = Object.keys(GROWTH_COLUMNS);
  const values = columns.map((column) => `value ->> '${column}'`);
  const updates = columns.map((column) => `${column} = excluded.${column}`);
  await runStatement(
    database,
    `INSERT INTO trainer_progress(trainer_id, ${columns.join(', ')})
    SELECT value ->> 'id', ${values.join(', ')} FROM json_each(?) WHERE true
    ON CONFLICT(trainer_id) DO UPDATE SET ${updates.join(', ')}`,
    [JSON.stringify(records)],
  );
}
