import type sqlite3 from 'sqlite3';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';

export interface ScheduledChampionship {
  id: number;
  name: string;
  region_name: string | null;
  starts_on: string;
  ends_on: string | null;
  status: 'scheduled' | 'ongoing' | 'completed' | 'canceled';
  winner_id: number | null;
  winner_name: string | null;
  /** Whether the played trainer is, or was, in it. */
  entered: number;
  /** The stage being played, or signed up for. Null for one saved without its rounds. */
  stage_type: string | null;
  stage_participants: number | null;
  /** How many are in that stage. */
  entrants: number;
}

export const trainerName = (alias: string): string => `trim(${alias}.fname || ' ' || COALESCE(${alias}.lname, ''))`;

/** The rounds as the author names them. */
export function stageName(type: string, participants: number | null): string {
  if (type === 'swiss') return 'Qualifying';
  if (type === 'group') return 'Groups';
  const late: Record<number, string | undefined> = { 8: 'Quarterfinals', 4: 'Semifinals', 2: 'Final' };
  return late[participants ?? 0] ?? `Round of ${participants ?? '?'}`;
}

/** Championships that start in a season. Saved ones from before the simulation have a month and no day. */
export const findSeasonChampionships = (
  database: sqlite3.Database,
  season: { from: string; to: string },
  playedTrainerId: number,
): Promise<ScheduledChampionship[]> =>
  queryAll(
    database,
    `WITH season AS (SELECT * FROM tournament_event WHERE substr(start_date, 1, 7) BETWEEN substr(?1, 1, 7) AND substr(?2, 1, 7)),
      latest AS (
        SELECT stage.id, stage.tournament_event_id AS event_id, template.stage_type, template.participants,
          ROW_NUMBER() OVER (PARTITION BY stage.tournament_event_id ORDER BY template.seq DESC) AS age
        FROM stage_event stage JOIN stage_template template ON template.id = stage.stage_template_id
        WHERE stage.tournament_event_id IN (SELECT id FROM season)
      ),
      winner AS (
        SELECT award.source_event_id AS event_id, trainer.id, ${trainerName('trainer')} AS name
        FROM trainer_badge award JOIN badge ON badge.id = award.badge_id AND substr(badge.code, -7) = '_winner'
          JOIN trainer ON trainer.id = award.trainer_id
        WHERE award.source_event_id IN (SELECT id FROM season)
      )
    SELECT season.id, template.name, region.name AS region_name, season.start_date AS starts_on, season.end_date AS ends_on, season.status,
      winner.id AS winner_id, winner.name AS winner_name, latest.stage_type, latest.participants AS stage_participants,
      (SELECT COUNT(*) FROM tournament_participant WHERE stage_event_id = latest.id) AS entrants,
      EXISTS (SELECT 1 FROM team_member member JOIN tournament_participant participant ON participant.id = member.participant_id
          JOIN stage_event stage ON stage.id = participant.stage_event_id
        WHERE member.trainer_id = ?3 AND stage.tournament_event_id = season.id) AS entered
    FROM season JOIN tournament_template template ON template.id = season.template_id
      LEFT JOIN region ON region.id = template.region_id
      LEFT JOIN latest ON latest.event_id = season.id AND latest.age = 1
      LEFT JOIN winner ON winner.event_id = season.id
    ORDER BY season.start_date, season.id`,
    [season.from, season.to, playedTrainerId],
  );

export interface OwnMatch {
  event_id: number;
  tournament: string;
  stage_type: string;
  stage_participants: number | null;
  opponent_id: number;
  opponent_name: string;
}

/** The played trainer's match waiting to be played on a date. */
export const findOwnMatch = (database: sqlite3.Database, playedTrainerId: number, date: string): Promise<OwnMatch | null> =>
  queryOne(
    database,
    `SELECT event.id AS event_id, tournament.name AS tournament, stage.stage_type, stage.participants AS stage_participants,
      opponent.id AS opponent_id, ${trainerName('opponent')} AS opponent_name
    FROM match JOIN stage_event ON stage_event.id = match.stage_event_id
      JOIN stage_template stage ON stage.id = stage_event.stage_template_id
      JOIN tournament_event event ON event.id = stage_event.tournament_event_id
      JOIN tournament_template tournament ON tournament.id = event.template_id
      JOIN team_member own ON own.participant_id IN (match.participant_a_id, match.participant_b_id) AND own.trainer_id = ?
      JOIN team_member other ON other.participant_id IN (match.participant_a_id, match.participant_b_id) AND other.trainer_id <> own.trainer_id
      JOIN trainer opponent ON opponent.id = other.trainer_id
    WHERE match.winner_id IS NULL AND match.scheduled_at <= ? ORDER BY match.scheduled_at, match.id LIMIT 1`,
    [playedTrainerId, date],
  );
