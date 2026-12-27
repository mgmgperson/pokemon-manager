import type sqlite3 from 'sqlite3';
import type { BattleRules } from '../../../engines/battling/team-picker';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import type { Fields } from '../../../reference-data/enums/fields';

export interface WorldClock {
  id: number;
  /** The morning of this day, with nothing on it played yet. */
  date: string;
  /** Null until the save plays its first day. */
  dice_seed: number | null;
}

export interface DueMatch {
  id: number;
  scheduled_at: string;
  participant_a_id: number;
  participant_b_id: number;
  trainer_a_id: number | null;
  trainer_b_id: number | null;
  field_id: Fields | null;
  rule_set_id: number | null;
}

export async function findWorldClock(database: sqlite3.Database): Promise<WorldClock | null> {
  const columns = await queryAll<{ name: string }>(database, 'PRAGMA table_info(game_state)');
  const seed = columns.some(({ name }) => name === 'dice_seed') ? 'dice_seed' : 'NULL AS dice_seed';
  // Unquoted, current_date is SQLite's name for today's real date.
  return queryOne<WorldClock>(
    database,
    `SELECT id, "current_date" AS date, ${seed} FROM game_state ORDER BY last_played_at DESC, id DESC LIMIT 1`,
  );
}

export async function saveDiceSeed(database: sqlite3.Database, clockId: number, seed: number): Promise<void> {
  const columns = await queryAll<{ name: string }>(database, 'PRAGMA table_info(game_state)');
  if (!columns.some(({ name }) => name === 'dice_seed'))
    await runStatement(database, 'ALTER TABLE game_state ADD COLUMN dice_seed INTEGER');
  await runStatement(database, 'UPDATE game_state SET dice_seed = ? WHERE id = ?', [seed, clockId]);
}

export async function moveClock(database: sqlite3.Database, clockId: number, date: string): Promise<void> {
  await runStatement(
    database,
    `UPDATE game_state SET "current_date" = ?, last_played_at = datetime('now') WHERE id = ?`,
    [date, clockId],
  );
}

/** Unplayed battles on or before a date, so an overdue one is never skipped. */
export function findDueMatches(database: sqlite3.Database, date: string): Promise<DueMatch[]> {
  return queryAll<DueMatch>(
    database,
    `SELECT match.id, match.scheduled_at, match.participant_a_id, match.participant_b_id, match.field_id, stage.rule_set_id,
      a.trainer_id AS trainer_a_id, b.trainer_id AS trainer_b_id
    FROM match
      JOIN stage_event ON stage_event.id = match.stage_event_id
      JOIN stage_template stage ON stage.id = stage_event.stage_template_id AND stage.fixture_kind = 'battle'
      LEFT JOIN team_member a ON a.participant_id = match.participant_a_id
      LEFT JOIN team_member b ON b.participant_id = match.participant_b_id
    WHERE match.winner_id IS NULL AND match.scheduled_at <= ?
    ORDER BY match.scheduled_at, match.id`,
    [date],
  );
}

/** Battle rules by rule set, from the save's own rule table. */
export async function findBattleRules(database: sqlite3.Database): Promise<Map<number, BattleRules>> {
  const rows = await queryAll<{ rule_set_id: number; team_size: number; legendary: string }>(
    database,
    `SELECT size.rule_set_id, CAST(size.value AS INTEGER) AS team_size, legendary.value AS legendary
    FROM rule size JOIN rule legendary ON legendary.rule_set_id = size.rule_set_id AND legendary.key = 'allow_legendary'
    WHERE size.key = 'max_team_size'`,
  );
  return new Map(
    rows.map(({ rule_set_id: id, team_size: teamSize, legendary }) => [
      id,
      { teamSize, legendaryLimit: legendary === 'true' ? teamSize : 0 },
    ]),
  );
}

export async function saveMatchResult(
  database: sqlite3.Database,
  matchId: number,
  result: { winnerId: number; score: readonly [number, number]; field: Fields },
): Promise<void> {
  await runStatement(database, 'UPDATE match SET winner_id = ?, score_a = ?, score_b = ?, field_id = ? WHERE id = ?', [
    result.winnerId,
    ...result.score,
    result.field,
    matchId,
  ]);
}
