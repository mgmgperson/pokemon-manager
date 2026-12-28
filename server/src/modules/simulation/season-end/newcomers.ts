import type sqlite3 from 'sqlite3';
import { generateFieldRatings } from '../../../generators/fieldRatingGenerator';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateName } from '../../../generators/nameGenerator';
import { generatePokemonTeam } from '../../../generators/pokemonGenerator';
import { generatePokemonDetails } from '../../../generators/pokemonSetGenerator';
import { weightedSampleTypes } from '../../../generators/populateTrainerGenerator';
import { addTourDays } from '../../../generators/tours/tourResults';
import { chooseWeighted } from '../../trainers/population/trainer-population-allocation';
import { generatePopulationRatings, normalizedName } from '../../trainers/population/trainer-population-proposal.service';
import type { TrainerToSave } from '../../trainers/population/trainer-population-write.repository';
import { spreadDice } from '../growth/growth-curve';
import { pwtrFor, typicalOverall } from '../growth/typical';
import { findActivePwtrs, findHomeCities, findHomeRegions, findNames, type HomeCity, type HomeRegion } from './season-end.repository';

// People breaking into the world's top 10,000: mostly teenagers, and a few late bloomers.

const DAYS_A_YEAR = 365.25;
const AGE = { from: 12, most: 20, late: 34 };
const LATE_BLOOMERS = 1 / 8;
/** Compared with what is typical for their age: whoever gets this far is a little better, by luck more than that. */
const OVERALL = { better: 1.5, spread: 4.5, least: 45, most: 82 };
const TEAM = { smallest: 6, extra: 4, yearsForOneMore: 5 };
const SPECIALISTS = 0.5;

/** Regions rise and fall slowly: a tenth of a good or bad spell is gone after a year. */
const REGION_LUCK = { kept: 0.9, spread: 0.3, years: 30 };

function regionLuck(diceSeed: number, region: number, year: number): number {
  let luck = 0;
  for (let past = year - REGION_LUCK.years; past <= year; past += 1)
    luck = REGION_LUCK.kept * luck + Math.sqrt(1 - REGION_LUCK.kept ** 2) * spreadDice(seededRandom(`${diceSeed}:region:${region}:${past}`));
  return luck;
}

/** Half by how many people live there, half by how many trainers it has now, times its luck. */
export function regionWeights(regions: readonly HomeRegion[], diceSeed: number, year: number): number[] {
  const people = regions.reduce((sum, { population }) => sum + population, 0);
  const trainers = regions.reduce((sum, region) => sum + region.trainers, 0);
  return regions.map(
    (region) => (region.population / people + region.trainers / trainers) * Math.exp(REGION_LUCK.spread * regionLuck(diceSeed, region.id, year)),
  );
}

export function drawAge(random: () => number): number {
  if (random() < LATE_BLOOMERS) return AGE.most + (AGE.late - AGE.most) * random();
  return AGE.from + ((AGE.most - AGE.from) / 2) * (random() + random());
}

export const drawOverall = (age: number, random: () => number): number =>
  Math.round(Math.min(OVERALL.most, Math.max(OVERALL.least, typicalOverall(age) + OVERALL.better + OVERALL.spread * spreadDice(random))));

interface Arrival {
  key: string;
  age: number;
  overall: number;
  home: HomeCity;
  name: { fname: string; lname: string };
  /** Everyone active, best first. */
  pwtrs: readonly number[];
}

function toTrainer(arrival: Arrival, date: string, random: () => number): TrainerToSave {
  const { key, age, overall, home, name, pwtrs } = arrival;
  const pwtr = pwtrFor(overall);
  const year = Number(date.slice(0, 4));
  const birthdate = addTourDays(date, -Math.ceil(age * DAYS_A_YEAR));
  const { generalRatings, formatRatings, mentalRatings } = generatePopulationRatings(pwtr, year, overall, random);
  const teamSize = TEAM.smallest + Math.floor(random() * TEAM.extra) + Math.max(0, Math.floor((age - AGE.most) / TEAM.yearsForOneMore));
  const typeCount = random() < SPECIALISTS ? 1 + Math.floor(2 * random()) : 0;
  const team = generatePokemonTeam(overall, weightedSampleTypes(typeCount, random), undefined, undefined, {
    teamSize,
    specialSlots: Array.from({ length: teamSize }, () => ({ rarity: 'normal' as const, mega: false, gmax: false })),
    uniqueSpecies: true,
    defaultFormsOnly: true,
    random,
  });
  const fieldRatings = generateFieldRatings(
    team.map((one) => ({ ...one, is_mega: Number(one.is_mega), is_gigantamax: Number(one.is_gigantamax) })),
    { overall, typing: generalRatings.typingRating, mixed: generalRatings.mixedRating, special: generalRatings.specialRating },
  );
  return {
    key,
    profile: {
      ...name,
      regionId: home.region_id,
      hometownCityId: home.id,
      birthdate,
      pwtrRating: pwtr,
      peakRating: pwtr,
      peakRank: 1 + pwtrs.filter((other) => other > pwtr).length,
      activeStatus: true,
    },
    ratingYear: year,
    generalRatings,
    formatRatings,
    mentalRatings,
    fieldRatings,
    pokemon: team.map((one) => ({
      speciesId: one.species_id,
      pokemonId: one.pokemon_id,
      name: one.name,
      level: one.level,
      typeIds: one.types,
      isMega: one.is_mega,
      isGigantamax: one.is_gigantamax,
      details: generatePokemonDetails({
        battleCounterMode: 'unrecorded-zero',
        trainerId: 0,
        trainerFirstName: name.fname,
        trainerLastName: name.lname,
        trainerPwtrRating: pwtr,
        trainerBirthdate: birthdate,
        speciesId: one.species_id,
        pokemonId: one.pokemon_id,
        level: one.level,
        gameDate: date,
        rosterLevels: team.map(({ level }) => level),
        random,
      }),
    })),
  };
}

/** Draws this many new trainers, each from their own dice. Nothing is saved. */
export async function drawNewcomers(database: sqlite3.Database, count: number, date: string, diceSeed: number): Promise<TrainerToSave[]> {
  const cities = Map.groupBy(await findHomeCities(database), ({ region_id: region }) => region);
  const regions = (await findHomeRegions(database)).filter(({ id }) => cities.has(id));
  const weights = regionWeights(regions, diceSeed, Number(date.slice(0, 4)));
  const taken = new Set((await findNames(database)).map(({ fname, lname }) => normalizedName(fname, lname)));
  const pwtrs = await findActivePwtrs(database);
  const newcomers: TrainerToSave[] = [];
  for (let number = 1; number <= count; number += 1) {
    const key = `${diceSeed}:newcomer:${date}:${number}`;
    const random = seededRandom(key);
    const homes = cities.get(chooseWeighted(regions, weights, random).id) ?? [];
    const home = chooseWeighted(homes, homes.map(({ population }) => population), random);
    const age = drawAge(random);
    const overall = drawOverall(age, random);
    let name;
    // Nobody shares a full name, so searching for someone finds one person.
    do name = await generateName(database, home.region_id, random() < 0.5 ? 'M' : 'F', undefined, random);
    while (taken.has(normalizedName(name.fname, name.lname)));
    taken.add(normalizedName(name.fname, name.lname));
    newcomers.push(toTrainer({ key, age, overall, home, name, pwtrs }, date, random));
  }
  return newcomers;
}
