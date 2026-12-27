import type sqlite3 from 'sqlite3';
import { FIELD_COLUMNS, generateFieldRatings } from '../../../generators/fieldRatingGenerator';
import { calculatePokemonStats } from '../../../generators/pokemonSetGenerator';
import { initPokemon } from '../../../reference-data/pokemon';
import {
  findGrowingPokemon,
  findRatingRows,
  savePokemonLevels,
  saveRatingRows,
  type GrowingPokemon,
  type PokemonLevel,
  type RatingRow,
} from './growth.repository';

// Moves everything about how good a trainer is by the same step: battles read overall, format and field
// ratings together, so moving one alone could make a better trainer weaker.

export interface TrainerChange {
  trainer_id: number;
  /** Overall points gained; negative when lost. */
  points: number;
  /** Levels every Pokemon of theirs gains; negative when lost. */
  levels: number;
}

const BEST_RATING = 99;
const moved = (rating: number | null, points: number): number | null =>
  rating === null ? null : Math.min(BEST_RATING, Math.max(1, Math.round(rating + points)));

const moveAll = (row: RatingRow, points: number): RatingRow => ({
  ...row,
  ratings: Object.fromEntries(Object.entries(row.ratings).map(([column, rating]) => [column, moved(rating, points)])),
});

const levelAfter = ({ level, level_met_at: met }: GrowingPokemon, levels: number): number => Math.max(met ?? 1, Math.round(level + levels));

function withStats(pokemon: GrowingPokemon, level: number): PokemonLevel {
  const stats = calculatePokemonStats(pokemon.pokemon_id, level, {
    natureId: pokemon.nature_id,
    ivHp: pokemon.iv_hp,
    ivAttack: pokemon.iv_attack,
    ivDefense: pokemon.iv_defense,
    ivSpecialAttack: pokemon.iv_special_attack,
    ivSpecialDefense: pokemon.iv_special_defense,
    ivSpeed: pokemon.iv_speed,
    evHp: pokemon.ev_hp,
    evAttack: pokemon.ev_attack,
    evDefense: pokemon.ev_defense,
    evSpecialAttack: pokemon.ev_special_attack,
    evSpecialDefense: pokemon.ev_special_defense,
    evSpeed: pokemon.ev_speed,
  });
  return { id: pokemon.id, level, ...stats };
}

function fieldRatings(team: readonly GrowingPokemon[], { ratings }: RatingRow): Record<string, number> {
  return generateFieldRatings([...team], {
    overall: ratings.overall_rating ?? 0,
    typing: ratings.typing_rating ?? 0,
    mixed: ratings.mixed_rating ?? 0,
    special: ratings.special_rating ?? 0,
  });
}

/** Applies each trainer's change to their ratings and Pokemon. Run it inside a transaction. */
export async function changeTrainers(database: sqlite3.Database, changes: readonly TrainerChange[]): Promise<void> {
  initPokemon();
  const byTrainer = new Map(changes.map((change) => [change.trainer_id, change]));
  const ids = [...byTrainer.keys()];
  const pointsOf = ({ trainer_id: id }: RatingRow): number => byTrainer.get(id)?.points ?? 0;

  const pokemon = await findGrowingPokemon(database, ids);
  const levels = new Map(pokemon.map((one) => [one.id, levelAfter(one, byTrainer.get(one.trainer_id)?.levels ?? 0)]));
  const teams = Map.groupBy(pokemon, (one) => one.trainer_id);

  const general = await findRatingRows(database, 'rating', ids);
  const before = new Map(general.map((row) => [row.trainer_id, row]));
  // A field rating moves by what the generator says it should, so whatever was set by hand is kept.
  const fields = (await findRatingRows(database, 'field_rating', ids)).map((row): RatingRow => {
    const own = before.get(row.trainer_id);
    if (!own) return row;
    const team = teams.get(row.trainer_id) ?? [];
    const was = fieldRatings(team, own);
    const now = fieldRatings(team.map((one) => ({ ...one, level: levels.get(one.id) ?? one.level })), moveAll(own, pointsOf(own)));
    return { ...row, ratings: Object.fromEntries(FIELD_COLUMNS.map((column) => [column, moved(row.ratings[column], now[column] - was[column])])) };
  });

  await saveRatingRows(database, 'field_rating', fields);
  await saveRatingRows(database, 'rating', general.map((row) => moveAll(row, pointsOf(row))));
  for (const table of ['format_rating', 'mental_rating'] as const)
    await saveRatingRows(database, table, (await findRatingRows(database, table, ids)).map((row) => moveAll(row, pointsOf(row))));
  await savePokemonLevels(
    database,
    pokemon.map((one) => withStats(one, levels.get(one.id) ?? one.level)),
  );
}
