import type sqlite3 from 'sqlite3';
import { generateFieldRatings } from '../../../generators/fieldRatingGenerator';
import { calculatePokemonStats } from '../../../generators/pokemonSetGenerator';
import { initPokemon } from '../../../reference-data/pokemon';
import {
  findRatingRows,
  savePokemonLevels,
  saveRatingRows,
  type GrowingPokemon,
  type PokemonLevel,
  type RatingRow,
} from './growth.repository';

// Moves everything about how good a trainer is by the same step: battles read overall, format and field
// ratings together, so moving one alone could make a better trainer weaker.

/** What the field ratings look at in a Pokemon. */
export type TeamPokemon = Pick<GrowingPokemon, 'species_id' | 'pokemon_id' | 'level' | 'is_mega' | 'is_gigantamax'>;

/**
 * How far ratings shown as 99 really are above it, by column. Without this a 99 would stay on the way up and drop
 * on the way down, so the best would lose a point every time their overall went up and back.
 */
export type AboveBest = ReadonlyMap<string, number>;

export interface TrainerChange {
  trainer_id: number;
  /** Overall points gained; negative when lost. */
  points: number;
  team: readonly GrowingPokemon[];
  /** New levels by Pokemon; those left out stay as they are. */
  levels: ReadonlyMap<number, number>;
  /** Pokemon that have just come to them, already saved by the caller. */
  joined?: readonly TeamPokemon[];
  aboveBest?: AboveBest;
}

const BEST_RATING = 99;

/** Moves a row's ratings and notes in `above` which of them would be better than the best shown. */
function moveRow(row: RatingRow, above: Map<string, number>, pointsFor: (column: string) => number): RatingRow {
  const moved = Object.entries(row.ratings).map(([column, rating]) => {
    if (rating === null) return [column, null];
    const exact = Math.max(1, Math.round(rating + (rating === BEST_RATING ? (above.get(column) ?? 0) : 0) + pointsFor(column)));
    if (exact > BEST_RATING) above.set(column, exact - BEST_RATING);
    else above.delete(column);
    return [column, Math.min(BEST_RATING, exact)];
  });
  return { ...row, ratings: Object.fromEntries(moved) as RatingRow['ratings'] };
}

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

function fieldRatings(team: readonly TeamPokemon[], { ratings }: RatingRow): Record<string, number> {
  return generateFieldRatings([...team], {
    overall: ratings.overall_rating ?? 0,
    typing: ratings.typing_rating ?? 0,
    mixed: ratings.mixed_rating ?? 0,
    special: ratings.special_rating ?? 0,
  });
}

/** Applies each trainer's change to their ratings and Pokemon, and gives back their new `aboveBest`. Run it inside a transaction. */
export async function changeTrainers(database: sqlite3.Database, changes: readonly TrainerChange[]): Promise<Map<number, AboveBest>> {
  initPokemon();
  const byTrainer = new Map(changes.map((change) => [change.trainer_id, change]));
  const aboveBest = new Map(changes.map(({ trainer_id: id, aboveBest: above }) => [id, new Map(above)]));
  const ids = [...byTrainer.keys()];
  const move = (row: RatingRow): RatingRow =>
    moveRow(row, aboveBest.get(row.trainer_id) ?? new Map<string, number>(), () => byTrainer.get(row.trainer_id)?.points ?? 0);

  const general = await findRatingRows(database, 'rating', ids);
  const before = new Map(general.map((row) => [row.trainer_id, row]));
  const after = new Map(general.map((row) => [row.trainer_id, move(row)]));
  // A field rating moves by what the generator says it should, so whatever was set by hand is kept.
  const fields = (await findRatingRows(database, 'field_rating', ids)).map((row): RatingRow => {
    const [own, now, change] = [before.get(row.trainer_id), after.get(row.trainer_id), byTrainer.get(row.trainer_id)];
    if (!own || !now || !change) return row;
    const { team, levels, joined = [] } = change;
    const was = fieldRatings(team, own);
    const is = fieldRatings([...team.map((one) => ({ ...one, level: levels.get(one.id) ?? one.level })), ...joined], now);
    // Rounded first, because a few of them are halves and would creep up with every up and down.
    return moveRow(row, aboveBest.get(row.trainer_id) ?? new Map<string, number>(), (column) => Math.round(is[column]) - Math.round(was[column]));
  });

  await saveRatingRows(database, 'field_rating', fields);
  await saveRatingRows(database, 'rating', [...after.values()]);
  for (const table of ['format_rating', 'mental_rating'] as const)
    await saveRatingRows(database, table, (await findRatingRows(database, table, ids)).map(move));
  await savePokemonLevels(
    database,
    changes.flatMap(({ team, levels }) =>
      team.flatMap((one) => {
        const level = levels.get(one.id) ?? one.level;
        return level === one.level ? [] : [withStats(one, level)];
      }),
    ),
  );
  return aboveBest;
}
