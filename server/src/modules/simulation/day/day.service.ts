import { randomInt } from 'crypto';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { simulateBattle, type BattlePokemon } from '../../../engines/battling/battle-engine';
import type { BattleRules } from '../../../engines/battling/team-picker';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { addTourDays } from '../../../generators/tours/tourResults';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { RequestError } from '../../../infrastructure/http/request-error';
import { Fields } from '../../../reference-data/enums/fields';
import { loadTeams, type BattleFormat } from '../../battling/singles/singles-teams';
import { updateMatchTable } from '../../competitions/championships/championship-save';
import { refreshAdoptedTitles } from '../../competitions/title-history/title-history.service';
import { prepareChampionships } from '../championships/championship.service';
import { prepareProgress } from '../results/results.repository';
import { recordMatches, type FinishedMatch } from '../results/results.service';
import { playWeeklyMatches } from '../weekly-matches/weekly-matches';
import {
  findBattleRules,
  findDueMatches,
  findWorldClock,
  moveClock,
  saveDiceSeed,
  type DueMatch,
} from './day.repository';

const MAX_DICE_SEED = 2 ** 31;

const advanceInput = z.strictObject({ days: z.number().int().min(1).max(366) });

export interface AdvanceResult {
  /** The save's new date: the morning of the first day not played yet. */
  date: string;
  matches: number;
}

interface PlayableMatch extends BattleFormat {
  match: DueMatch;
  trainers: [number, number];
}

function toPlayable(match: DueMatch, rulesById: ReadonlyMap<number, BattleRules>): PlayableMatch {
  const rules = rulesById.get(match.rule_set_id ?? 0);
  if (!rules) throw new RequestError(409, `Match ${match.id} has no battle rules`);
  if (match.trainer_a_id === null || match.trainer_b_id === null)
    throw new RequestError(409, `Match ${match.id} is missing a trainer`);
  // Championships are always neutral; anything played elsewhere names its field in advance.
  const field = match.field_id ?? Fields.NEUTRAL;
  return { match, trainers: [match.trainer_a_id, match.trainer_b_id], rules, field };
}

async function playDueMatches(database: sqlite3.Database, date: string, diceSeed: number): Promise<number> {
  const due = await findDueMatches(database, date);
  if (due.length === 0) return 0;
  const rulesById = await findBattleRules(database);
  const matches = due.map((match) => toPlayable(match, rulesById));

  // Teams are read once for each kind of battle being played today.
  const formatKey = ({ field, rules }: BattleFormat): string => `${field}:${rules.teamSize}:${rules.legendaryLimit}`;
  const teams = new Map<string, Map<number, BattlePokemon[]>>();
  for (const format of matches) {
    const key = formatKey(format);
    if (teams.has(key)) continue;
    const trainerIds = new Set(matches.filter((match) => formatKey(match) === key).flatMap(({ trainers }) => trainers));
    teams.set(key, await loadTeams(database, [...trainerIds], format));
  }
  const teamOf = (trainerId: number, format: BattleFormat): BattlePokemon[] => {
    const team = teams.get(formatKey(format))?.get(trainerId);
    if (!team) throw new RequestError(409, `Trainer ${trainerId} has no ratings or cannot field ${format.rules.teamSize} Pokemon`);
    return team;
  };

  const finished = matches.map((playable): FinishedMatch => {
    const { match, trainers, field } = playable;
    const outcome = simulateBattle({
      teams: [teamOf(trainers[0], playable), teamOf(trainers[1], playable)],
      // Its own dice, named by who meets when, so no other match or event ever changes them.
      random: seededRandom(`${diceSeed}:match:${match.scheduled_at}:${trainers.join(':')}`),
    });
    return { id: match.id, participants: [match.participant_a_id, match.participant_b_id], trainers, field, outcome };
  });
  await recordMatches(database, finished);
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
    await prepareProgress(database);
    const matches = await playDueMatches(database, clock.date, diceSeed);
    await playWeeklyMatches(database, clock.date, diceSeed);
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
