import type sqlite3 from 'sqlite3';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { matchScoreColumns } from '../../competitions/tournaments/tournament.repository';

/** Everyone who took part in a stage of a championship held since a trial began. */
const ENTRIES = `SELECT event.id AS event_id, event.edition_label AS label, event.start_date, event.end_date, template.region_id,
    CAST(substr(event.start_date, 1, 4) AS INTEGER) + (substr(event.start_date, 6, 2) >= '11') AS season, stage_type.stage_type, member.trainer_id
  FROM tournament_event event
    JOIN tournament_template template ON template.id = event.template_id
    JOIN stage_event stage ON stage.tournament_event_id = event.id
    JOIN stage_template stage_type ON stage_type.id = stage.stage_template_id
    JOIN tournament_participant participant ON participant.stage_event_id = stage.id
    JOIN team_member member ON member.participant_id = participant.id
  WHERE event.start_date >= $from`;

/**
 * What must hold whenever a day has been played. Each query finds what breaks its rule and names it;
 * $from is the trial's first day and $now its last.
 */
const RULES: readonly { rule: string; broken: string }[] = [
  {
    rule: 'Every match due has been played',
    broken: `SELECT 'match ' || id AS what FROM match WHERE winner_id IS NULL AND scheduled_at < $now`,
  },
  {
    rule: 'Every championship that is over has one winner',
    broken: `SELECT event.edition_label AS what FROM tournament_event event WHERE event.start_date >= $from AND event.end_date < $now
      AND event.status <> 'canceled' AND (event.status <> 'completed' OR 1 <> (SELECT COUNT(*) FROM trainer_badge award JOIN badge ON badge.id = award.badge_id
        WHERE award.source_event_id = event.id AND substr(badge.code, -7) = '_winner'))`,
  },
  {
    rule: 'Nobody enters where they have already won',
    broken: `SELECT entry.label || ', trainer ' || entry.trainer_id AS what FROM entry
        JOIN trainer_badge award ON award.trainer_id = entry.trainer_id AND substr(award.awarded_at, 1, 7) < substr(entry.start_date, 1, 7)
        JOIN badge ON badge.id = award.badge_id AND badge.category = 'conference' AND substr(badge.code, -7) = '_winner'
      WHERE badge.region_id = entry.region_id AND entry.stage_type = 'swiss' AND entry.start_date < $now`,
  },
  {
    rule: 'Nobody enters where they hold a title',
    broken: `SELECT entry.label || ', trainer ' || entry.trainer_id AS what FROM entry
        JOIN title_reign reign ON reign.trainer_id = entry.trainer_id AND reign.starts_on < entry.start_date
          AND (reign.ends_on IS NULL OR reign.ends_on > entry.start_date)
        JOIN title_scope scope ON scope.id = reign.scope_id AND scope.region_id = entry.region_id
      WHERE entry.stage_type = 'swiss' AND entry.start_date < $now`,
  },
  {
    rule: 'Nobody gets past qualifying twice in a region in one season',
    broken: `SELECT 'trainer ' || trainer_id || ' in ' || season AS what FROM entry WHERE stage_type = 'group'
      GROUP BY trainer_id, region_id, season HAVING COUNT(*) > 1`,
  },
  {
    rule: 'Nobody is in two championships at once',
    broken: `SELECT 'trainer ' || trainer_id || ', ' || label AS what FROM (
        SELECT trainer_id, label, start_date, LAG(end_date) OVER (PARTITION BY trainer_id ORDER BY start_date, event_id) AS last_end
        FROM entry WHERE stage_type = 'swiss')
      WHERE last_end >= start_date`,
  },
  {
    rule: 'Nobody battles twice in a day',
    broken: `SELECT 'trainer ' || member.trainer_id || ' on ' || side.day AS what FROM (
        SELECT participant_a_id AS participant_id, scheduled_at AS day FROM match WHERE scheduled_at >= $from
        UNION ALL SELECT participant_b_id, scheduled_at FROM match WHERE scheduled_at >= $from) side
        JOIN team_member member ON member.participant_id = side.participant_id
      GROUP BY member.trainer_id, side.day HAVING COUNT(*) > 1`,
  },
  {
    rule: 'No region has two Champions or five Elite Four',
    broken: `SELECT 'region ' || region_id AS what FROM champion GROUP BY region_id HAVING COUNT(*) > 1
      UNION ALL SELECT 'region ' || region_id FROM elite_four GROUP BY region_id HAVING COUNT(*) > 4`,
  },
  { rule: 'Nothing points at something missing', broken: `SELECT DISTINCT "table" || ' to ' || parent AS what FROM pragma_foreign_key_check` },
];

/** What was already decided before a trial, and may never change: one line of text for each result, badge and past reign. */
async function readPast(database: sqlite3.Database): Promise<string[]> {
  const [scoreA, scoreB] = await matchScoreColumns(database);
  const tables = [
    `SELECT 'match' AS what, m.id, m.winner_id, ${scoreA} AS score_a, ${scoreB} AS score_b FROM match m WHERE m.winner_id IS NOT NULL`,
    `SELECT 'badge' AS what, id, trainer_id, badge_id, awarded_at FROM trainer_badge`,
    `SELECT 'reign' AS what, id, scope_id, trainer_id, starts_on, ends_on FROM title_reign WHERE ends_on IS NOT NULL`,
  ];
  const rows: unknown[] = [];
  for (const sql of tables) rows.push(...(await queryAll(database, sql)));
  return rows.map((row) => JSON.stringify(row));
}

export interface BrokenRule {
  rule: string;
  count: number;
  example: string;
}

/** Checks a trial against the rules and against the save it was copied from. */
export async function findBrokenRules(
  original: sqlite3.Database,
  trial: sqlite3.Database,
  dates: { from: string; now: string },
): Promise<BrokenRule[]> {
  const problems: BrokenRule[] = [];
  const report = (rule: string, found: readonly string[]): void => {
    if (found.length > 0) problems.push({ rule, count: found.length, example: found[0] });
  };
  for (const { rule, broken } of RULES) {
    // Written in as text because each query uses only some of them; both are dates from the save itself.
    const sql = `WITH entry AS (${ENTRIES}) ${broken}`.replaceAll('$from', `'${dates.from}'`).replaceAll('$now', `'${dates.now}'`);
    report(rule, (await queryAll<{ what: string }>(trial, sql)).map(({ what }) => what));
  }
  const kept = new Set(await readPast(trial));
  report('Nothing decided before the trial has changed', (await readPast(original)).filter((row) => !kept.has(row)));
  return problems;
}
