import type sqlite3 from 'sqlite3';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { positiveIdSchema } from '../title-history/title-history.validation';
import { matchScoreColumns } from '../tournaments/tournament.repository';

// How far one trainer got in each Regional Championship.

interface Placement {
  event_id: number;
  label: string;
  start_date: string;
  /** The badge for how far they got, such as `indigo_conf_top8`. */
  badge_code: string;
}

interface LastMatch {
  opponent_id: number;
  opponent_name: string;
  won: boolean;
  /** Pokemon knocked out by the trainer and by the opponent. */
  score: number | null;
  opponent_score: number | null;
}

export interface TrainerChampionship extends Placement {
  /** The match that ended their run, or the final they won; null without a saved bracket. */
  last_match: LastMatch | null;
}

interface MatchRow extends Omit<LastMatch, 'won'> {
  event_id: number;
  won: number;
}

/** Newest first. */
export async function trainerChampionships(database: sqlite3.Database, trainerId: unknown): Promise<TrainerChampionship[]> {
  const id = positiveIdSchema.parse(Number(trainerId));
  const [scoreA, scoreB] = await matchScoreColumns(database);
  const [placements, matches] = await Promise.all([
    queryAll<Placement>(
      database,
      `SELECT event.id AS event_id, event.edition_label AS label, event.start_date, badge.code AS badge_code
      FROM trainer_badge award
        JOIN badge ON badge.id=award.badge_id AND badge.category='conference'
        JOIN tournament_event event ON event.id=award.source_event_id
      WHERE award.trainer_id=? ORDER BY event.start_date DESC, event.id DESC`,
      [id],
    ),
    // Later rounds come last, so the last row of an event is where the run ended.
    queryAll<MatchRow>(
      database,
      // CROSS JOIN keeps this to one pass over all matches; there is no index by entrant.
      `WITH own AS MATERIALIZED (SELECT participant_id FROM team_member WHERE trainer_id=?)
      SELECT stage.tournament_event_id AS event_id, opponent.id AS opponent_id,
        trim(opponent.fname || ' ' || COALESCE(opponent.lname, '')) AS opponent_name, m.winner_id=own.participant_id AS won,
        CASE WHEN m.participant_a_id=own.participant_id THEN ${scoreA} ELSE ${scoreB} END AS score,
        CASE WHEN m.participant_a_id=own.participant_id THEN ${scoreB} ELSE ${scoreA} END AS opponent_score
      FROM match m
        CROSS JOIN own ON own.participant_id IN (m.participant_a_id, m.participant_b_id)
        JOIN team_member other ON other.participant_id=m.participant_a_id+m.participant_b_id-own.participant_id
        JOIN trainer opponent ON opponent.id=other.trainer_id
        JOIN stage_event stage ON stage.id=m.stage_event_id
        JOIN stage_template template ON template.id=stage.stage_template_id
      WHERE m.winner_id IS NOT NULL
        AND (m.participant_a_id IN (SELECT participant_id FROM own) OR m.participant_b_id IN (SELECT participant_id FROM own))
      ORDER BY template.seq, m.id`,
      [id],
    ),
  ]);
  const last = new Map(matches.map(({ event_id: eventId, won, ...match }) => [eventId, { ...match, won: won === 1 }]));
  return placements.map((placement) => ({ ...placement, last_match: last.get(placement.event_id) ?? null }));
}
