import type sqlite3 from 'sqlite3';
import { simulateBattle } from '../../../engines/battling/battle-engine';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { Fields } from '../../../reference-data/enums/fields';
import { loadTeams, type BattleFormat } from '../../battling/singles/singles-teams';
import { moveRatings, resultOf, type RatedResult } from '../results/results.service';

// A stand-in for the PPL, so PWTR moves between championships. Only the ratings are saved; the caller gets the
// results, so the played trainer's own can be told. Delete this folder and its call in day.service.ts when the PPL (change 027) is built.

const FORMAT: BattleFormat = { rules: { teamSize: 6, legendaryLimit: 0 }, field: Fields.NEUTRAL };
/** How often anyone plays. The PPL will decide who really does. */
const CHANCE_TO_PLAY = 0.7;
/** Each trainer's PWTR is moved by up to this much before pairing neighbours, so opponents vary but stay close. */
const OPPONENT_SPREAD = 600;

export interface WeeklyResult extends RatedResult {
  /** Pokemon each side knocked out. */
  winnerScore: number;
  loserScore: number;
}

interface Player {
  id: number;
  pwtr_rating: number;
}

/** Saturdays from November to June. */
function isMatchDay(date: string): boolean {
  const day = new Date(`${date}T00:00:00.000Z`);
  const month = day.getUTCMonth() + 1;
  return day.getUTCDay() === 6 && (month >= 11 || month <= 6);
}

/** Everyone active who is not away at a championship. */
const findPlayers = (database: sqlite3.Database): Promise<Player[]> =>
  queryAll(
    database,
    `SELECT id, pwtr_rating FROM trainer WHERE active_status = 1 AND pwtr_rating IS NOT NULL AND id NOT IN (
      SELECT member.trainer_id FROM tournament_event event
        JOIN stage_event stage ON stage.tournament_event_id = event.id
        JOIN tournament_participant participant ON participant.stage_event_id = stage.id
        JOIN team_member member ON member.participant_id = participant.id
      WHERE event.status = 'ongoing')
    ORDER BY id`,
  );

/** This week's pairs. Everyone has their own dice, so adding a trainer does not change who else plays. */
function drawPairs(players: readonly Player[], dice: string): [number, number][] {
  const drawn = players.flatMap(({ id, pwtr_rating: rating }) => {
    const random = seededRandom(`${dice}:${id}`);
    return random() < CHANCE_TO_PLAY ? [{ id, place: rating + OPPONENT_SPREAD * (random() + random() - 1) }] : [];
  });
  drawn.sort((a, b) => a.place - b.place || a.id - b.id);
  // With an odd number someone sits out. Anyone may, or it would always be one of the best.
  if (drawn.length % 2 === 1) drawn.splice(Math.floor(seededRandom(`${dice}:sits out`)() * drawn.length), 1);
  return Array.from({ length: drawn.length / 2 }, (_, pair) => [drawn[2 * pair].id, drawn[2 * pair + 1].id]);
}

export async function playWeeklyMatches(database: sqlite3.Database, date: string, diceSeed: number): Promise<WeeklyResult[]> {
  if (!isMatchDay(date)) return [];
  const players = await findPlayers(database);
  const teams = await loadTeams(database, players.map(({ id }) => id), FORMAT);
  const dice = `${diceSeed}:weekly:${date}`;
  const results = drawPairs(players.filter(({ id }) => teams.has(id)), dice).map((pair): WeeklyResult => {
    const [a, b] = pair;
    const outcome = simulateBattle({
      teams: [teams.get(a) ?? [], teams.get(b) ?? []],
      random: seededRandom(`${dice}:${a}:${b}`),
    });
    const { score, winner } = outcome;
    return { ...resultOf(pair, outcome), winnerScore: score[winner], loserScore: score[1 - winner] };
  });
  await moveRatings(database, results);
  return results;
}
