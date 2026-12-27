import { randomInt } from 'crypto';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { simulateBattle, type BattlePokemon } from '../../../engines/battling/battle-engine';
import { pickTeam, trainerBattleRating, type BattleRules, type TrainerBattleRatings } from '../../../engines/battling/team-picker';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { addTourDays } from '../../../generators/tours/tourResults';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { RequestError } from '../../../infrastructure/http/request-error';
import { Fields } from '../../../reference-data/enums/fields';
import { findBattlePokemon, findSinglesRatings } from '../../battling/singles/singles.repository';
import { updateMatchTable } from '../../competitions/championships/championship-save';
import { prepareChampionships } from '../championships/championship.service';
import { refreshAdoptedTitles } from '../../competitions/title-history/title-history.service';
import {
  findBattleRules,
  findDueMatches,
  findWorldClock,
  moveClock,
  saveDiceSeed,
  saveMatchResult,
  type DueMatch,
} from './day.repository';

const MAX_DICE_SEED = 2 ** 31;

const advanceInput = z.strictObject({ days: z.number().int().min(1).max(366) });

export interface AdvanceResult {
  /** The save's new date: the morning of the first day not played yet. */
  date: string;
  matches: number;
}

interface PlayableMatch {
  match: DueMatch;
  trainers: [number, number];
  rules: BattleRules;
  field: Fields;
}

type TeamOf = (trainerId: number, field: Fields, rules: BattleRules) => BattlePokemon[];

function toPlayable(match: DueMatch, rulesById: ReadonlyMap<number, BattleRules>): PlayableMatch {
  const rules = rulesById.get(match.rule_set_id ?? 0);
  if (!rules) throw new RequestError(409, `Match ${match.id} has no battle rules`);
  if (match.trainer_a_id === null || match.trainer_b_id === null)
    throw new RequestError(409, `Match ${match.id} is missing a trainer`);
  // Championships are always neutral; anything played elsewhere names its field in advance.
  const field = match.field_id ?? Fields.NEUTRAL;
  return { match, trainers: [match.trainer_a_id, match.trainer_b_id], rules, field };
}

/** Reads everything today's battles need at once and returns a picker for each trainer's team. */
async function loadTeams(database: sqlite3.Database, matches: readonly PlayableMatch[]): Promise<TeamOf> {
  const trainerIds = [...new Set(matches.flatMap(({ trainers }) => trainers))];
  const rosters = await findBattlePokemon(database, trainerIds);
  const ratings = new Map<string, Map<number, TrainerBattleRatings>>();
  const formatKey = (field: Fields, { teamSize }: BattleRules): string => `${field}:${teamSize}`;
  for (const { field, rules } of matches) {
    const key = formatKey(field, rules);
    if (ratings.has(key)) continue;
    const size = rules.teamSize === 3 ? 'threes_rating' : 'sixes_rating';
    ratings.set(key, await findSinglesRatings(database, trainerIds, field, size));
  }
  return (trainerId, field, rules) => {
    const trainerRatings = ratings.get(formatKey(field, rules))?.get(trainerId);
    if (!trainerRatings) throw new RequestError(409, `Trainer ${trainerId} has no ratings to battle with`);
    const team = pickTeam({
      roster: rosters.get(trainerId) ?? [],
      field,
      trainerRating: trainerBattleRating(trainerRatings),
      rules,
    });
    if (team.length < rules.teamSize)
      throw new RequestError(409, `Trainer ${trainerId} cannot field ${rules.teamSize} Pokemon`);
    return team;
  };
}

async function playDueMatches(database: sqlite3.Database, date: string, diceSeed: number): Promise<number> {
  const due = await findDueMatches(database, date);
  if (due.length === 0) return 0;
  const rulesById = await findBattleRules(database);
  const matches = due.map((match) => toPlayable(match, rulesById));
  const teamOf = await loadTeams(database, matches);
  for (const { match, trainers, rules, field } of matches) {
    const { winner, score } = simulateBattle({
      teams: [teamOf(trainers[0], field, rules), teamOf(trainers[1], field, rules)],
      // Its own dice, named by who meets when, so no other match or event ever changes them.
      random: seededRandom(`${diceSeed}:match:${match.scheduled_at}:${trainers.join(':')}`),
    });
    const winnerId = winner === 0 ? match.participant_a_id : match.participant_b_id;
    await saveMatchResult(database, match.id, { winnerId, score, field });
  }
  return matches.length;
}

/** Plays the save's current date and moves it to the next. A day that fails leaves the save as it was. */
export function playDay(selected: sqlite3.Database): Promise<AdvanceResult> {
  return withSaveConnection(selected, true, async (database) => {
    const clock = await findWorldClock(database);
    if (!clock) throw new RequestError(404, 'This save has no date to play from');
    let diceSeed = clock.dice_seed;
    if (diceSeed === null) {
      diceSeed = randomInt(MAX_DICE_SEED);
      await saveDiceSeed(database, clock.id, diceSeed);
    }
    await updateMatchTable(database);
    const matches = await playDueMatches(database, clock.date, diceSeed);
    const date = addTourDays(clock.date, 1);
    await prepareChampionships({ database, tomorrow: date, diceSeed });
    await refreshAdoptedTitles(database, date);
    await moveClock(database, clock.id, date);
    return { date, matches };
  });
}

/** Plays several days, each saved on its own: a day that fails keeps the ones before it. */
export async function advanceDays(selected: sqlite3.Database, input: unknown): Promise<AdvanceResult> {
  const { days } = advanceInput.parse(input);
  let result = await playDay(selected);
  for (let day = 1; day < days; day += 1) {
    const next = await playDay(selected);
    result = { date: next.date, matches: result.matches + next.matches };
  }
  return result;
}
