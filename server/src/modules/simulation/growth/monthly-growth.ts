import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { createGeneratedPokemonInstance } from '../../trainers/pokemon/pokemon.repository';
import { seasonOf } from '../championships/championship-calendar';
import { ageOn } from '../championships/championship-signups';
import {
  findGrowingTrainers,
  findRatingRows,
  findTeams,
  prepareGrowth,
  saveGrowth,
  saveRatingRows,
  type GrowingPokemon,
  type GrowingTrainer,
  type GrowthRecord,
  type RatingRow,
} from './growth.repository';
import { changeTrainers, type TeamPokemon, type TrainerChange } from './growth.service';
import {
  newPokemonChance,
  nextLuck,
  overallNextMonth,
  roomToGrow,
  roundByChance,
  spreadDice,
  trainedNextMonth,
} from './growth-curve';
import { findFirstMonth } from './history.repository';
import { drawNewPokemon } from './new-pokemon';
import { LEVELS_PER_POINT, typicalOverall } from './typical';

// At each month's end every active trainer and their Pokemon change a little. Results of matches are never looked at.

const TRAINING_RATINGS = ['training_rating', 'facilities_rating', 'motivation_rating', 'determination_rating'];
const CONDITIONING = 'conditioning_rating';
const MONTHS = 12;
/** Those ratings wander: about nine tenths of what sets someone apart is left after a year, spread as widely as today. */
const WANDER = { kept: 0.9 ** (1 / MONTHS), spread: 9 };

type Scores = ReadonlyMap<number, number>;

/** How far above or below their overall these ratings are, compared with everyone else: 0 is ordinary. */
function compareWithEveryone(trainers: readonly GrowingTrainer[], mental: ReadonlyMap<number, RatingRow>, columns: readonly string[]): Scores {
  const gaps = trainers.flatMap(({ id, overall }) => {
    const ratings = columns.flatMap((column) => mental.get(id)?.ratings[column] ?? []);
    return ratings.length === columns.length ? [{ id, gap: ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length - overall }] : [];
  });
  const average = gaps.reduce((sum, { gap }) => sum + gap, 0) / gaps.length;
  const spread = Math.sqrt(gaps.reduce((sum, { gap }) => sum + (gap - average) ** 2, 0) / gaps.length) || 1;
  return new Map(gaps.map(({ id, gap }) => [id, (gap - average) / spread]));
}

function wander(row: RatingRow, overall: number, random: () => number): RatingRow {
  const ratings = { ...row.ratings };
  for (const column of [...TRAINING_RATINGS, CONDITIONING]) {
    const rating = ratings[column];
    if (rating === null) continue;
    const next = overall + (rating - overall) * WANDER.kept + WANDER.spread * Math.sqrt(1 - WANDER.kept ** 2) * spreadDice(random);
    ratings[column] = Math.min(99, Math.max(1, roundByChance(next, random)));
  }
  return { ...row, ratings };
}

/** The highest-level Pokemon, and the one they have had longest when several share that level. */
const aceOf = (team: readonly GrowingPokemon[]): GrowingPokemon | undefined =>
  [...team].sort((a, b) => b.level - a.level || (a.date_met_at ?? '').localeCompare(b.date_met_at ?? '') || a.id - b.id).at(0);

interface GrownTrainer {
  trainer: GrowingTrainer;
  random: () => number;
  record: GrowthRecord;
  overall: number;
  trained: number;
  /** Levels their Pokemon gain on average. */
  gain: number;
  joins: boolean;
}

function newLevels(team: readonly GrowingPokemon[], { overall, gain, random }: GrownTrainer, date: string): Map<number, number> {
  const levels = new Map<number, number>();
  if (gain <= 0) return levels;
  const ace = aceOf(team);
  for (const one of team) {
    const yearsAsAce = one === ace ? Math.max(0, ageOn(one.date_met_at ?? date, date)) : null;
    const gained = roundByChance(gain * roomToGrow({ level: one.level, yearsAsAce }, overall), random);
    if (gained > 0) levels.set(one.id, one.level + gained);
  }
  return levels;
}

/** One trainer's month: how good they get, and what that means for their Pokemon. */
function growOne(trainer: GrowingTrainer, scores: { training: number; conditioning: number; levelling: number }, date: string, random: () => number): GrownTrainer {
  const { id, overall: shown, exact_overall: exact, roster } = trainer;
  // Someone edited by hand since last month goes on from what was typed.
  const was = exact !== null && Math.round(exact) === shown ? exact : shown;
  const age = ageOn(trainer.birthdate, date);
  const luck = nextLuck(trainer.growth_luck ?? spreadDice(random), random);
  const overall = Math.min(99, Math.max(1, overallNextMonth({ age, overall: was, luck, ...scores }) - scores.levelling));
  const trainedBefore = trainer.pokemon_overall ?? was;
  const trained = trainedNextMonth(trainedBefore, overall);
  return {
    trainer,
    random,
    record: { id, exact_overall: overall, growth_luck: luck, pokemon_overall: trained, above_best: trainer.above_best },
    overall,
    trained,
    gain: LEVELS_PER_POINT * (trained - trainedBefore),
    joins: random() < newPokemonChance({ age, overall, roster }),
  };
}

/** Saves a Pokemon that joins, if one does, and says what changes for the trainer; null when nothing visible does. */
async function toChange(database: sqlite3.Database, grown: GrownTrainer, team: readonly GrowingPokemon[], date: string): Promise<TrainerChange | null> {
  const { trainer, overall, trained, random, joins } = grown;
  const points = Math.round(overall) - trainer.overall;
  const levels = newLevels(team, grown, date);
  if (points === 0 && levels.size === 0 && !joins) return null;
  const joined: TeamPokemon[] = [];
  if (joins) {
    const pokemon = drawNewPokemon({ ...trainer, overall, trained }, team, date, random);
    await createGeneratedPokemonInstance(database, pokemon);
    joined.push({
      species_id: pokemon.speciesId,
      pokemon_id: pokemon.pokemonId,
      level: pokemon.level,
      is_mega: Number(pokemon.isMega),
      is_gigantamax: Number(pokemon.isGigantamax),
    });
  }
  const aboveBest = new Map(JSON.parse(trainer.above_best ?? '[]') as [string, number][]);
  return { trainer_id: trainer.id, points, team, levels, joined, aboveBest };
}

/** How much better a field is than what is typical for each trainer's age, on average. */
const compareWithTypical = (field: readonly { overall: number; birthdate: string }[], date: string): number =>
  field.reduce((sum, { overall, birthdate }) => sum + overall - typicalOverall(ageOn(birthdate, date)), 0) / field.length;

/**
 * What everyone loses at the season's end so that the field stays as good for its age as when the save began. A rating
 * compares someone with the rest of the world's best 10,000; without this, stars would become ordinary. Age counts
 * because children growing up would otherwise look like everyone getting better, and pull the adults down.
 */
async function seasonLevelling(database: sqlite3.Database, trainers: readonly GrowingTrainer[], date: string): Promise<number> {
  const first = date === seasonOf(date).to ? await findFirstMonth(database) : [];
  if (first.length === 0) return 0;
  const month = String(first[0].month);
  return compareWithTypical(trainers, date) - compareWithTypical(first, `${month.slice(0, 4)}-${month.slice(4)}-28`);
}

/** Grows everyone by one month, on its last day. The same dice seed always gives the same month. */
export async function growTrainers(database: sqlite3.Database, date: string, diceSeed: number): Promise<void> {
  await prepareGrowth(database);
  const trainers = await findGrowingTrainers(database);
  const mental = new Map((await findRatingRows(database, 'mental_rating', trainers.map(({ id }) => id))).map((row) => [row.trainer_id, row]));
  const training = compareWithEveryone(trainers, mental, TRAINING_RATINGS);
  const conditioning = compareWithEveryone(trainers, mental, [CONDITIONING]);

  const levelling = await seasonLevelling(database, trainers, date);
  const grown = trainers.map((trainer) => {
    const scores = { training: training.get(trainer.id) ?? 0, conditioning: conditioning.get(trainer.id) ?? 0, levelling };
    return growOne(trainer, scores, date, seededRandom(`${String(diceSeed)}:growth:${date}:${String(trainer.id)}`));
  });
  const wandered = grown.flatMap(({ trainer, random }) => {
    const row = mental.get(trainer.id);
    return row ? [wander(row, trainer.overall, random)] : [];
  });
  await saveRatingRows(database, 'mental_rating', wandered);

  const changing = grown.filter(({ trainer, overall, gain, joins }) => Math.round(overall) !== trainer.overall || gain > 0 || joins);
  const teams = await findTeams(database, changing.map(({ trainer }) => trainer.id));
  const changes: TrainerChange[] = [];
  for (const one of changing) {
    const change = await toChange(database, one, teams.get(one.trainer.id) ?? [], date);
    if (change) changes.push(change);
  }
  const aboveBest = await changeTrainers(database, changes);
  await saveGrowth(
    database,
    grown.map(({ record }) => {
      const above = aboveBest.get(record.id);
      return above ? { ...record, above_best: above.size > 0 ? JSON.stringify([...above]) : null } : record;
    }),
  );
}
