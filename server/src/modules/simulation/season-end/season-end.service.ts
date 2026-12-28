import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { initPokemon } from '../../../reference-data/pokemon';
import { createPopulationTrainers } from '../../trainers/population/trainer-population-write.repository';
import { ageOn } from '../championships/championship-signups';
import { findActiveTrainers } from '../championships/championship.repository';
import { leavingChance } from './leaving';
import { drawNewcomers } from './newcomers';
import { findSeated, prepareComings, retireTrainers, saveDates } from './season-end.repository';

/**
 * The evening of 31 October: some trainers leave and as many arrive, so the save stays the world's best 10,000.
 * Run it after the day's matches and before the next season is planned, when no match is waiting for anyone.
 */
export async function endSeason(database: sqlite3.Database, date: string, diceSeed: number): Promise<void> {
  initPokemon();
  await prepareComings(database);
  const seated = await findSeated(database);
  const leaving = (await findActiveTrainers(database))
    .filter(({ id, birthdate, overall }) => {
      const chance = leavingChance({ age: ageOn(birthdate, date), overall });
      return !seated.has(id) && seededRandom(`${diceSeed}:leaving:${date}:${id}`)() < chance;
    })
    .map(({ id }) => id);
  await retireTrainers(database, leaving, date);
  const created = await createPopulationTrainers(database, await drawNewcomers(database, leaving.length, date, diceSeed));
  await saveDates(database, 'joined_on', created.map(({ trainerId }) => trainerId), date);
}
