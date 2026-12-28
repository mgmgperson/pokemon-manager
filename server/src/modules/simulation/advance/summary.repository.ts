import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { trainerName } from '../names';

export interface RankedTrainer {
  id: number;
  name: string;
  rating: number;
}

/** Active trainers, best PWTR first. */
export const findRanking = (database: sqlite3.Database): Promise<RankedTrainer[]> =>
  queryAll(
    database,
    `SELECT id, ${trainerName('trainer')} AS name, pwtr_rating AS rating FROM trainer
    WHERE active_status = 1 AND pwtr_rating IS NOT NULL ORDER BY pwtr_rating DESC, id`,
  );

/** Trainers' names, for matches that are not saved. */
export async function findTrainerNames(database: sqlite3.Database, trainerIds: readonly number[]): Promise<Map<number, string>> {
  const rows = await queryAll<{ id: number; name: string }>(
    database,
    `SELECT id, ${trainerName('trainer')} AS name FROM trainer WHERE id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(trainerIds)],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}

export interface Leaver {
  id: number;
  name: string;
  birthdate: string;
  left_on: string;
}

/** Who left and how many joined at a season's end from one date up to another. */
export async function findComings(database: sqlite3.Database, days: { from: string; to: string }): Promise<{ left: Leaver[]; joined: number }> {
  if (!(await queryOne(database, "SELECT 1 FROM pragma_table_info('trainer_progress') WHERE name = 'left_on'"))) return { left: [], joined: 0 };
  const left = await queryAll<Leaver>(
    database,
    `SELECT trainer.id, ${trainerName('trainer')} AS name, trainer.birthdate, progress.left_on
    FROM trainer_progress progress JOIN trainer ON trainer.id = progress.trainer_id WHERE progress.left_on >= ? AND progress.left_on < ?`,
    [days.from, days.to],
  );
  const joined = await queryOne<{ count: number }>(
    database,
    'SELECT COUNT(*) AS count FROM trainer_progress WHERE joined_on >= ? AND joined_on < ?',
    [days.from, days.to],
  );
  return { left, joined: joined?.count ?? 0 };
}

/** A trainer's latest overall, or null without one. */
export async function findOverall(database: sqlite3.Database, trainerId: number): Promise<number | null> {
  const row = await queryOne<{ overall: number | null }>(
    database,
    'SELECT overall_rating AS overall FROM rating WHERE trainer_id = ? ORDER BY year DESC, id DESC LIMIT 1',
    [trainerId],
  );
  return row?.overall ?? null;
}

/** Pokemon that came to a trainer from one date up to another. */
export const findNewPokemon = (database: sqlite3.Database, days: { from: string; to: string }, trainerId: number): Promise<{ name: string; level: number }[]> =>
  queryAll(
    database,
    'SELECT nickname AS name, level FROM pokemon WHERE trainer_id = ? AND date_met_at >= ? AND date_met_at < ? ORDER BY id',
    [trainerId, days.from, days.to],
  );

export interface MatchResult {
  date: string;
  tournament: string;
  stage_type: string;
  stage_participants: number | null;
  winner_id: number;
  winner_name: string;
  winner_birthdate: string | null;
  winner_region: string | null;
  winner_score: number;
  loser_name: string;
  loser_score: number;
}

const findResults = (database: sqlite3.Database, days: { from: string; to: string }, which: string, values: readonly number[]): Promise<MatchResult[]> =>
  queryAll(
    database,
    `SELECT match.scheduled_at AS date, tournament.name AS tournament, stage.stage_type, stage.participants AS stage_participants,
      winner.id AS winner_id, ${trainerName('winner')} AS winner_name, winner.birthdate AS winner_birthdate, region.name AS winner_region,
      CASE match.winner_id WHEN match.participant_a_id THEN match.score_a ELSE match.score_b END AS winner_score, ${trainerName('loser')} AS loser_name, CASE match.winner_id WHEN match.participant_a_id THEN match.score_b ELSE match.score_a END AS loser_score
    FROM match JOIN stage_event ON stage_event.id = match.stage_event_id
      JOIN stage_template stage ON stage.id = stage_event.stage_template_id
      JOIN tournament_event event ON event.id = stage_event.tournament_event_id
      JOIN tournament_template tournament ON tournament.id = event.template_id
      JOIN team_member won ON won.participant_id = match.winner_id
      JOIN team_member lost ON lost.participant_id = match.participant_a_id + match.participant_b_id - match.winner_id
      JOIN trainer winner ON winner.id = won.trainer_id JOIN trainer loser ON loser.id = lost.trainer_id
      LEFT JOIN region ON region.id = winner.region_id
    WHERE match.scheduled_at >= ? AND match.scheduled_at < ? AND ${which} ORDER BY match.scheduled_at, match.id`,
    [days.from, days.to, ...values],
  );

/** A trainer's results from one date up to another. */
export const findOwnResults = (database: sqlite3.Database, days: { from: string; to: string }, trainerId: number): Promise<MatchResult[]> =>
  findResults(database, days, '? IN (won.trainer_id, lost.trainer_id)', [trainerId]);

export const findFinals = (database: sqlite3.Database, days: { from: string; to: string }): Promise<MatchResult[]> =>
  findResults(database, days, "stage.stage_type = 'single_elim' AND stage.participants = 2", []);

/** Dated in the game, so the inbox keeps the order things happened in. */
export async function sendMessage(database: sqlite3.Database, message: { date: string; subject: string; body: string }): Promise<number> {
  const { lastInsertId } = await runStatement(
    database,
    "INSERT INTO message(sent_at, sender, subject, body, is_read, message_type) VALUES (?, 'Summary', ?, ?, FALSE, 'news')",
    [message.date, message.subject, message.body],
  );
  return lastInsertId;
}
