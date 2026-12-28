import type sqlite3 from 'sqlite3';
import { addTourDays } from '../../../generators/tours/tourResults';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { matchScoreColumns } from '../../competitions/tournaments/tournament.repository';
import { championshipsFrom, HOST_REGIONS, seasonOf } from '../championships/championship-calendar';

/** Everyone who took part in a stage of a championship. Ones from before the simulation start at the last 32. */
const ENTRIES = `SELECT event.id AS event_id, event.edition_label AS label, event.start_date, event.end_date, template.region_id,
    CAST(substr(event.start_date, 1, 4) AS INTEGER) + (substr(event.start_date, 6, 2) >= '11') AS season, stage_type.stage_type, member.trainer_id
  FROM tournament_event event
    JOIN tournament_template template ON template.id = event.template_id
    JOIN stage_event stage ON stage.tournament_event_id = event.id
    JOIN stage_template stage_type ON stage_type.id = stage.stage_template_id
    JOIN tournament_participant participant ON participant.stage_event_id = stage.id
    JOIN team_member member ON member.participant_id = participant.id`;

/**
 * What must hold whenever a day has been played. Each query finds what breaks its rule and names it;
 * $from is the trial's first day and $now its last, and $scoreA and $scoreB are a match's scores.
 */
const RULES: readonly { rule: string; broken: string }[] = [
  {
    rule: 'Every match due has been played',
    broken: `SELECT 'match ' || id AS what FROM match WHERE winner_id IS NULL AND scheduled_at < $now`,
  },
  {
    rule: 'Every winner was in the match and has the higher score',
    broken: `SELECT 'match ' || m.id AS what FROM match m WHERE m.winner_id IS NOT NULL AND m.scheduled_at >= $from
      AND NOT COALESCE(CASE m.winner_id WHEN m.participant_a_id THEN $scoreA > $scoreB WHEN m.participant_b_id THEN $scoreB > $scoreA END, FALSE)`,
  },
  {
    rule: 'Every championship that is over has one winner',
    broken: `SELECT event.edition_label AS what FROM tournament_event event WHERE event.start_date >= $from AND event.end_date < $now
      AND event.status <> 'canceled' AND (event.status <> 'completed' OR 1 <> (SELECT COUNT(*) FROM trainer_badge award JOIN badge ON badge.id = award.badge_id
        WHERE award.source_event_id = event.id AND substr(badge.code, -7) = '_winner'))`,
  },
  {
    rule: 'The winner badge belongs to whoever won the final',
    broken: `SELECT event.edition_label AS what FROM match final
        JOIN stage_event stage ON stage.id = final.stage_event_id
        JOIN stage_template template ON template.id = stage.stage_template_id AND template.stage_type = 'single_elim' AND template.participants = 2
        JOIN tournament_event event ON event.id = stage.tournament_event_id AND event.start_date >= $from
        JOIN team_member champion ON champion.participant_id = final.winner_id
      WHERE NOT EXISTS (SELECT 1 FROM trainer_badge award JOIN badge ON badge.id = award.badge_id AND substr(badge.code, -7) = '_winner'
        WHERE award.source_event_id = event.id AND award.trainer_id = champion.trainer_id)`,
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
    broken: `SELECT 'trainer ' || trainer_id || ' in ' || season AS what FROM entry WHERE stage_type <> 'swiss'
      GROUP BY trainer_id, region_id, season HAVING COUNT(DISTINCT event_id) > 1 AND MAX(start_date) >= $from`,
  },
  {
    rule: 'Nobody is in two championships at once',
    broken: `SELECT 'trainer ' || trainer_id || ', ' || label AS what FROM (
        SELECT trainer_id, label, start_date, MAX(end_date) OVER (PARTITION BY trainer_id ORDER BY start_date, event_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS last_end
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
    rule: 'Nobody shares a title',
    broken: `SELECT 'region ' || region_id AS what FROM champion GROUP BY region_id HAVING COUNT(*) > 1
      UNION ALL SELECT 'region ' || region_id FROM elite_four GROUP BY region_id HAVING COUNT(*) > 4
      UNION ALL SELECT 'the Grand Champions' FROM (SELECT COUNT(*) AS held FROM grand_champion) WHERE held > 1`,
  },
  {
    rule: 'Every rating is between 1 and 99',
    broken: `SELECT 'trainer ' || rating.trainer_id AS what FROM rating JOIN format_rating format ON format.rating_id = rating.id
        JOIN field_rating field ON field.rating_id = rating.id JOIN mental_rating mental ON mental.rating_id = rating.id
      WHERE MIN(overall_rating, typing_rating, sixes_rating, threes_rating, neutral_field_rating, icy_field_rating, training_rating) < 1
        OR MAX(overall_rating, typing_rating, sixes_rating, threes_rating, neutral_field_rating, icy_field_rating, training_rating) > 99`,
  },
  {
    rule: 'No Pokemon that has just joined is a double',
    broken: `SELECT 'trainer ' || trainer_id || ', species ' || species_id AS what FROM pokemon
      GROUP BY trainer_id, species_id HAVING COUNT(*) > 1 AND MAX(date_met_at) >= $from`,
  },
  {
    rule: 'Nobody who has left still plays or signs up',
    broken: `SELECT entry.label || ', trainer ' || entry.trainer_id AS what FROM entry JOIN trainer ON trainer.id = entry.trainer_id
      WHERE trainer.active_status <> 1 AND entry.end_date >= $now`,
  },
  { rule: 'Nothing points at something missing', broken: `SELECT DISTINCT "table" || ' to ' || parent AS what FROM pragma_foreign_key_check` },
];

/** Titles whose holder retired, or where the holders and the open reigns name different trainers. */
const WRONG_TITLES = `WITH holder AS (SELECT 'champion' AS kind, region_id, trainer_id FROM champion
      UNION ALL SELECT 'elite_four', region_id, trainer_id FROM elite_four UNION ALL SELECT 'grand_champion', NULL, trainer_id FROM grand_champion),
    reigning AS (SELECT scope.kind, scope.region_id, reign.trainer_id FROM title_reign reign JOIN title_scope scope ON scope.id = reign.scope_id
      WHERE reign.ends_on IS NULL)
  SELECT kind || ' of region ' || COALESCE(region_id, 'none') || ', trainer ' || trainer_id AS what FROM (
    SELECT * FROM (SELECT * FROM holder EXCEPT SELECT * FROM reigning) UNION SELECT * FROM (SELECT * FROM reigning EXCEPT SELECT * FROM holder)
    UNION SELECT holder.* FROM holder JOIN trainer ON trainer.id = holder.trainer_id AND trainer.active_status <> 1)`;

/** What was already decided before a trial, and may never change: one line of text for each result, badge and reign. */
async function readPast(database: sqlite3.Database): Promise<string[]> {
  const [scoreA, scoreB] = await matchScoreColumns(database);
  const tables = [
    `SELECT 'match' AS what, m.id, m.scheduled_at, m.participant_a_id, m.participant_b_id, m.winner_id, ${scoreA} AS score_a, ${scoreB} AS score_b FROM match m WHERE m.winner_id IS NOT NULL`,
    `SELECT 'badge' AS what, id, trainer_id, badge_id, awarded_at FROM trainer_badge`,
    `SELECT 'reign' AS what, id, scope_id, trainer_id, starts_on, ends_on FROM title_reign WHERE ends_on IS NOT NULL`,
    `SELECT 'start of reign' AS what, id, scope_id, trainer_id, starts_on FROM title_reign`,
  ];
  const lines: string[] = [];
  for (const sql of tables) for (const row of await queryAll(database, sql)) lines.push(JSON.stringify(row));
  return lines;
}

const readLevels = (database: sqlite3.Database): Promise<{ id: number; level: number }[]> => queryAll(database, 'SELECT id, level FROM pokemon WHERE level IS NOT NULL');

/** Championships the calendar has after a trial's first day that were neither held to the end nor are still going. */
async function findMissedChampionships(database: sqlite3.Database, { from, now }: { from: string; now: string }): Promise<string[]> {
  const held = await queryAll<{ region: string; month: string }>(
    database,
    `SELECT region.name AS region, substr(event.start_date, 1, 7) AS month FROM tournament_event event
      JOIN tournament_template template ON template.id = event.template_id JOIN region ON region.id = template.region_id
    WHERE event.status = 'completed' OR (event.status = 'ongoing' AND event.end_date >= ?)`,
    [now],
  );
  const kept = new Set(held.map(({ region, month }) => `${month} ${region}`));
  const planned: { region: string; start: string }[] = [];
  // The first season is planned at the end of the first day.
  for (let day = addTourDays(from, 1); day < now; day = addTourDays(seasonOf(day).to, 1))
    for (const region of HOST_REGIONS) planned.push(...championshipsFrom(day, region).map(({ start_date: start }) => ({ region, start })));
  return planned
    .filter(({ start }) => start < now)
    .map(({ region, start }) => `${start.slice(0, 7)} ${region}`)
    .filter((championship) => !kept.has(championship));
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
  const [scoreA, scoreB] = await matchScoreColumns(trial);
  for (const { rule, broken } of RULES) {
    // Written in as text because each query uses only some of them; the dates are the save's own.
    const sql = `WITH entry AS (${ENTRIES}) ${broken}`
      .replaceAll('$from', `'${dates.from}'`)
      .replaceAll('$now', `'${dates.now}'`)
      .replaceAll('$scoreA', scoreA)
      .replaceAll('$scoreB', scoreB);
    report(rule, (await queryAll<{ what: string }>(trial, sql)).map(({ what }) => what));
  }
  const active = async (database: sqlite3.Database): Promise<number> =>
    (await queryAll<{ id: number }>(database, 'SELECT id FROM trainer WHERE active_status = 1')).length;
  const [were, are] = [await active(original), await active(trial)];
  report('As many trainers are active as before', were === are ? [] : [`${are} instead of ${were}`]);
  report('Every championship on the calendar was held', await findMissedChampionships(trial, dates));
  // Older saves never had all their title history filled in, which is not the trial's doing.
  const wrongTitles = async (database: sqlite3.Database): Promise<string[]> => (await queryAll<{ what: string }>(database, WRONG_TITLES)).map(({ what }) => what);
  const wrongBefore = new Set(await wrongTitles(original));
  report('Every title keeps an active holder who agrees with the title history', (await wrongTitles(trial)).filter((title) => !wrongBefore.has(title)));
  const levelsBefore = new Map((await readLevels(original)).map(({ id, level }) => [id, level]));
  const lost = (await readLevels(trial)).filter(({ id, level }) => level < (levelsBefore.get(id) ?? 0));
  report('No Pokemon loses levels', lost.map(({ id }) => `Pokemon ${id}`));
  const kept = new Set(await readPast(trial));
  report('Nothing decided before the trial has changed', (await readPast(original)).filter((row) => !kept.has(row)));
  return problems;
}
