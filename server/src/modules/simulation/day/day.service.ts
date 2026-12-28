import { randomInt } from 'crypto';
import type sqlite3 from 'sqlite3';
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
import { seasonOf } from '../championships/championship-calendar';
import { prepareChampionships } from '../championships/championship.service';
import { saveMonth } from '../growth/history.repository';
import { growTrainers } from '../growth/monthly-growth';
import { prepareProgress } from '../results/results.repository';
import { recordMatches, type FinishedMatch } from '../results/results.service';
import { endSeason } from '../season-end/season-end.service';
import { playWeeklyMatches, type WeeklyResult } from '../weekly-matches/weekly-matches';
import {
  findBattleRules,
  findDueMatches,
  findWorldClock,
  moveClock,
  saveDiceSeed,
  type DueMatch,
} from './day.repository';

const MAX_DICE_SEED = 2 ** 31;

export interface PlayedDay {
  /** The save's new date: the morning of the first day not played yet. */
  date: string;
  matches: number;
  /** The stand-in matches, which are not saved. */
  weekly: readonly WeeklyResult[];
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
    const knockouts: [number, number][] = [];
    const outcome = simulateBattle({
      teams: [teamOf(trainers[0], playable), teamOf(trainers[1], playable)],
      onEvent: (event) => {
        if (event.kind === 'faint') knockouts.push([event.id, event.byId]);
      },
      // Its own dice, named by who meets when, so no other match or event ever changes them.
      random: seededRandom(`${diceSeed}:match:${match.scheduled_at}:${trainers.join(':')}`),
    });
    return { id: match.id, participants: [match.participant_a_id, match.participant_b_id], trainers, field, outcome, knockouts };
  });
  await recordMatches(database, finished);
  return matches.length;
}

/**
 * Plays the save's current date and moves it to the next. A day that fails leaves the save as it was.
 * With a date given it plays only that one, so two callers at once cannot both play a day.
 */
export function playDay(selected: sqlite3.Database, expected?: string): Promise<PlayedDay> {
  return withSaveConnection(selected, true, async (database) => {
    const clock = await findWorldClock(database);
    if (!clock) throw new RequestError(404, 'This save has no date to play from');
    if (expected !== undefined && clock.date !== expected)
      throw new RequestError(409, `The save has moved on to ${clock.date}. ${expected} was not played again.`);
    let diceSeed = clock.dice_seed;
    if (diceSeed === null) {
      diceSeed = randomInt(MAX_DICE_SEED);
      await saveDiceSeed(database, clock.id, diceSeed);
    }
    await updateMatchTable(database);
    await prepareProgress(database);
    const matches = await playDueMatches(database, clock.date, diceSeed);
    const weekly = await playWeeklyMatches(database, clock.date, diceSeed);
    const date = addTourDays(clock.date, 1);
    if (date.endsWith('-01')) {
      await growTrainers(database, clock.date, diceSeed);
      await saveMonth(database, clock.date);
    }
    if (date === seasonOf(date).from) await endSeason(database, clock.date, diceSeed);
    await prepareChampionships({ database, tomorrow: date, diceSeed });
    await refreshAdoptedTitles(database, date);
    await moveClock(database, clock.id, date);
    return { date, matches, weekly };
  });
}
