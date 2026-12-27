import type sqlite3 from 'sqlite3';
import { finalizeStatement, prepareStatement, queryAll, runPrepared, runStatement } from '../../../infrastructure/database/sqlite';
import type { Entrant, Pairing, PlayedMatch } from './championship-rounds';
import { KNOCKOUT_PLACES, QUALIFIER_PLACES, GROUPS } from './championship-rounds';

export interface ChampionshipTemplate {
  id: number;
  name: string;
  region_id: number;
  region_name: string;
  has_shared_format: number;
}

export interface ActiveChampionship {
  id: number;
  label: string;
  template_id: number;
  region_id: number;
  start_date: string;
  end_date: string;
  status: 'scheduled' | 'ongoing';
}

export interface Stage {
  id: number;
  stage_type: string;
  participants: number | null;
}

export interface StageEntrant extends Entrant {
  trainer_id: number;
}

export interface TrainerRegion {
  trainer_id: number;
  region_id: number;
}

export interface ActiveTrainer {
  id: number;
  region_id: number;
  birthdate: string;
  pwtr_rating: number;
  overall: number;
}

export const findTemplates = (database: sqlite3.Database): Promise<ChampionshipTemplate[]> =>
  queryAll(
    database,
    `SELECT template.id, template.name, region.id AS region_id, region.name AS region_name,
      EXISTS (SELECT 1 FROM stage_template WHERE tournament_template_id=template.id AND stage_type='swiss') AS has_shared_format
    FROM tournament_template template JOIN region ON region.id=template.region_id
    WHERE EXISTS (SELECT 1 FROM stage_template WHERE tournament_template_id=template.id AND participants=32)
    ORDER BY template.id`,
  );

/** Adds a region's championship, with rounds, badges, prizes and entry rules like those of an existing one. */
export async function foundChampionship(
  database: sqlite3.Database,
  model: ChampionshipTemplate,
  founded: { region: string; name: string; code: string; month: number },
): Promise<void> {
  const { lastInsertId: id, changes } = await runStatement(
    database,
    `INSERT INTO tournament_template(name,description,region_id,frequency,start_month,team_type,default_rule_set_id)
    SELECT ?, 'Conference of ' || region.name || '.', region.id, 'biennial', ?, model.team_type, model.default_rule_set_id
    FROM region JOIN tournament_template model ON model.id=? WHERE region.name=?`,
    [founded.name, founded.month, model.id, founded.region],
  );
  if (changes === 0) return;
  await runStatement(
    database,
    `INSERT INTO stage_template(tournament_template_id,seq,stage_type,participants,groups,best_of,rule_set_id,fixture_kind)
    SELECT ?, seq, stage_type, participants, groups, best_of, rule_set_id, fixture_kind FROM stage_template
    WHERE tournament_template_id=? ORDER BY seq`,
    [id, model.id],
  );
  await runStatement(
    database,
    `INSERT INTO badge(code,name,category,region_id,description,tournament_template_id)
    SELECT ? || substr(badge.code, instr(badge.code,'_conf_')+5), replace(badge.name,?,?), badge.category, founded.region_id,
      replace(badge.description,?,?), founded.id
    FROM badge JOIN tournament_template founded ON founded.id=?
    WHERE badge.tournament_template_id=? AND badge.category='conference' ORDER BY badge.id`,
    [founded.code, model.name, founded.name, model.name, founded.name, id, model.id],
  );
  await runStatement(
    database,
    `INSERT INTO prize(tournament_template_id,position,prize_type,value)
    SELECT ?, position, prize_type, replace(replace(value,?,?),upper(?),upper(?)) FROM prize WHERE tournament_template_id=? ORDER BY id`,
    [id, model.name, founded.name, model.region_name, founded.region, model.id],
  );
  await runStatement(
    database,
    `INSERT INTO qualification_rule(tournament_template_id,criterion_type,value,notes)
    SELECT founded.id, 'badge_count', '8, ' || founded.region_id, 'Eight ' || ? || ' gym badges'
    FROM tournament_template founded WHERE founded.id=?`,
    [founded.region, id],
  );
}

/**
 * Gives a championship the format every region shares from 2036: qualifying and groups with short
 * battles, then a full-battle knockout from 128. The rounds from 32 on stay, because saved brackets use them.
 */
export async function useSharedFormat(database: sqlite3.Database, templateId: number): Promise<void> {
  await runStatement(
    database,
    `DELETE FROM stage_template WHERE tournament_template_id=? AND (stage_type<>'single_elim' OR participants>32)`,
    [templateId],
  );
  const early = [
    { type: 'swiss', participants: null, groups: null, short: 1 },
    { type: 'group', participants: QUALIFIER_PLACES, groups: GROUPS, short: 1 },
    { type: 'single_elim', participants: KNOCKOUT_PLACES, groups: null, short: 0 },
    { type: 'single_elim', participants: KNOCKOUT_PLACES / 2, groups: null, short: 0 },
  ];
  await runStatement(
    database,
    `UPDATE stage_template SET seq=${early.length} + (SELECT COUNT(*) FROM stage_template larger
      WHERE larger.tournament_template_id=stage_template.tournament_template_id AND larger.participants>=stage_template.participants)
    WHERE tournament_template_id=?`,
    [templateId],
  );
  for (const [index, { type, participants, groups, short }] of early.entries())
    await runStatement(
      database,
      `INSERT INTO stage_template(tournament_template_id,seq,stage_type,participants,groups,best_of,rule_set_id,fixture_kind)
      SELECT template.id, ?, ?, ?, ?, 1, CASE WHEN ? THEN template.default_rule_set_id ELSE knockout.rule_set_id END, 'battle'
      FROM tournament_template template
        JOIN stage_template knockout ON knockout.tournament_template_id=template.id AND knockout.participants=32
      WHERE template.id=?`,
      [index + 1, type, participants, groups, short, templateId],
    );
}

export const findHeldMonths = (database: sqlite3.Database, from: string): Promise<{ template_id: number; month: string }[]> =>
  queryAll(database, 'SELECT template_id, substr(start_date,1,7) AS month FROM tournament_event WHERE substr(start_date,1,7)>=?', [
    from.slice(0, 7),
  ]);

export async function addChampionship(
  database: sqlite3.Database,
  championship: { template_id: number; label: string; start_date: string; end_date: string },
): Promise<number> {
  const { lastInsertId } = await runStatement(
    database,
    "INSERT INTO tournament_event(template_id,edition_label,start_date,end_date,status) VALUES(?,?,?,?,'scheduled')",
    [championship.template_id, championship.label, championship.start_date, championship.end_date],
  );
  return lastInsertId;
}

export const findActiveChampionships = (database: sqlite3.Database): Promise<ActiveChampionship[]> =>
  queryAll(
    database,
    `SELECT event.id, event.edition_label AS label, event.template_id, template.region_id, event.start_date, event.end_date, event.status
    FROM tournament_event event JOIN tournament_template template ON template.id=event.template_id
    WHERE event.status IN ('scheduled','ongoing')
      AND EXISTS (SELECT 1 FROM stage_template WHERE tournament_template_id=template.id AND stage_type='swiss')
    ORDER BY event.start_date, event.id`,
  );

export async function setChampionshipStatus(database: sqlite3.Database, eventId: number, status: 'ongoing' | 'completed'): Promise<void> {
  await runStatement(database, 'UPDATE tournament_event SET status=? WHERE id=?', [status, eventId]);
}

export const findStages = (database: sqlite3.Database, eventId: number): Promise<Stage[]> =>
  queryAll(
    database,
    `SELECT stage.id, template.stage_type, template.participants FROM stage_event stage
      JOIN stage_template template ON template.id=stage.stage_template_id
    WHERE stage.tournament_event_id=? ORDER BY template.seq`,
    [eventId],
  );

export async function addStage(
  database: sqlite3.Database,
  eventId: number,
  stage: { type: string; participants: number | null; status: 'pending' | 'running' },
): Promise<number> {
  const { lastInsertId, changes } = await runStatement(
    database,
    `INSERT INTO stage_event(tournament_event_id,stage_template_id,status)
    SELECT event.id, stage.id, ? FROM tournament_event event JOIN stage_template stage ON stage.tournament_template_id=event.template_id
    WHERE event.id=? AND stage.stage_type=? AND stage.participants IS ?`,
    [stage.status, eventId, stage.type, stage.participants],
  );
  if (changes !== 1) throw new Error(`Championship ${eventId} has no ${stage.type} stage for ${stage.participants ?? 'all'} trainers`);
  return lastInsertId;
}

export async function setStageStatus(database: sqlite3.Database, stageId: number, status: 'running' | 'complete'): Promise<void> {
  await runStatement(database, 'UPDATE stage_event SET status=? WHERE id=?', [status, stageId]);
}

export const findEntrants = (database: sqlite3.Database, stageId: number): Promise<StageEntrant[]> =>
  queryAll(
    database,
    `SELECT participant.id, participant.seed, member.trainer_id FROM tournament_participant participant
      JOIN team_member member ON member.participant_id=participant.id
    WHERE participant.stage_event_id=? ORDER BY participant.id`,
    [stageId],
  );

/** Enters trainers in a stage, keeping their order. */
export async function addEntrants(
  database: sqlite3.Database,
  stageId: number,
  entrants: readonly { trainer_id: number; seed: number | null }[],
): Promise<StageEntrant[]> {
  const participant = await prepareStatement(database, 'INSERT INTO tournament_participant(stage_event_id,seed) VALUES(?,?)');
  const member = await prepareStatement(database, 'INSERT INTO team_member(participant_id,trainer_id) VALUES(?,?)');
  try {
    const added: StageEntrant[] = [];
    for (const { trainer_id: trainerId, seed } of entrants) {
      const id = await runPrepared(participant, [stageId, seed]);
      await runPrepared(member, [id, trainerId]);
      added.push({ id, seed: seed ?? 0, trainer_id: trainerId });
    }
    return added;
  } finally {
    await finalizeStatement(participant);
    await finalizeStatement(member);
  }
}

/** Takes back sign-ups of a stage nobody has played in. */
export async function removeEntrants(database: sqlite3.Database, entrantIds: readonly number[]): Promise<void> {
  const ids = [JSON.stringify(entrantIds)];
  await runStatement(database, 'DELETE FROM team_member WHERE participant_id IN (SELECT value FROM json_each(?))', ids);
  await runStatement(database, 'DELETE FROM tournament_participant WHERE id IN (SELECT value FROM json_each(?))', ids);
}

/** Seeds a stage's entrants, best first. */
export async function saveSeeds(database: sqlite3.Database, entrantIds: readonly number[]): Promise<void> {
  const update = await prepareStatement(database, 'UPDATE tournament_participant SET seed=? WHERE id=?');
  try {
    for (const [index, id] of entrantIds.entries()) await runPrepared(update, [index + 1, id]);
  } finally {
    await finalizeStatement(update);
  }
}

export interface RoundMatch extends PlayedMatch {
  round: number;
}

export const findStageMatches = (database: sqlite3.Database, stageId: number): Promise<RoundMatch[]> =>
  queryAll(
    database,
    `SELECT round, participant_a_id, participant_b_id, winner_id, score_a, score_b FROM match WHERE stage_event_id=? ORDER BY id`,
    [stageId],
  );

export async function addMatches(
  database: sqlite3.Database,
  round: { stageId: number; round: number; date: string },
  pairings: readonly Pairing[],
): Promise<void> {
  const insert = await prepareStatement(
    database,
    'INSERT INTO match(stage_event_id,round,participant_a_id,participant_b_id,scheduled_at) VALUES(?,?,?,?,?)',
  );
  try {
    for (const [a, b] of pairings) await runPrepared(insert, [round.stageId, round.round, a, b, round.date]);
  } finally {
    await finalizeStatement(insert);
  }
}

export const findActiveTrainers = (database: sqlite3.Database): Promise<ActiveTrainer[]> =>
  queryAll(
    database,
    `SELECT trainer.id, trainer.region_id, trainer.birthdate, trainer.pwtr_rating, latest.overall_rating AS overall
    FROM trainer JOIN (
      SELECT trainer_id, overall_rating, ROW_NUMBER() OVER (PARTITION BY trainer_id ORDER BY year DESC, id DESC) AS age FROM rating
    ) latest ON latest.trainer_id=trainer.id AND latest.age=1
    WHERE trainer.active_status=1 AND trainer.birthdate IS NOT NULL AND trainer.pwtr_rating IS NOT NULL
    ORDER BY trainer.id`,
  );

/** Everyone holding a title now; the Grand Champion is also a regional Champion somewhere or holds none. */
export const findTitleHolders = (database: sqlite3.Database): Promise<{ trainer_id: number; region_id: number | null }[]> =>
  queryAll(
    database,
    `SELECT trainer_id, region_id FROM champion UNION SELECT trainer_id, region_id FROM elite_four
    UNION SELECT trainer_id, NULL FROM grand_champion`,
  );

/** Past winners, saved and simulated. */
export const findChampionshipWinners = (database: sqlite3.Database): Promise<TrainerRegion[]> =>
  queryAll(
    database,
    `SELECT DISTINCT award.trainer_id, badge.region_id FROM trainer_badge award JOIN badge ON badge.id=award.badge_id
    WHERE badge.category='conference' AND substr(badge.code,-7)='_winner' AND badge.region_id IS NOT NULL`,
  );

/** Gives entrants the badge for how far they got, such as `top16` or `winner`. */
export async function awardPlace(
  database: sqlite3.Database,
  { id: eventId, template_id: templateId }: ActiveChampionship,
  award: { place: string; date: string; entrantIds: readonly number[] },
): Promise<void> {
  const { changes } = await runStatement(
    database,
    `INSERT INTO trainer_badge(trainer_id,badge_id,awarded_at,source_event_id,notes)
    SELECT member.trainer_id, badge.id, ?, ?, ? FROM team_member member
      JOIN badge ON badge.tournament_template_id=? AND badge.category='conference' AND badge.code LIKE '%\\_conf\\_' || ? ESCAPE '\\'
    WHERE member.participant_id IN (SELECT value FROM json_each(?)) ORDER BY member.participant_id`,
    [award.date, eventId, JSON.stringify({ source: 'simulation' }), templateId, award.place, JSON.stringify(award.entrantIds)],
  );
  if (changes !== award.entrantIds.length) throw new Error(`Championship ${eventId} has no badge for ${award.place}`);
}

/** Everyone who ever held a title, and whether they founded that region's league. */
export const findPastHolders = (database: sqlite3.Database): Promise<{ trainer_id: number; region_name: string | null; founder: number }[]> =>
  queryAll(
    database,
    `SELECT DISTINCT reign.trainer_id, region.name AS region_name,
      reign.starts_on=(SELECT MIN(first.starts_on) FROM title_reign first JOIN title_scope title ON title.id=first.scope_id
        WHERE title.region_id=scope.region_id) AS founder
    FROM title_reign reign JOIN title_scope scope ON scope.id=reign.scope_id LEFT JOIN region ON region.id=scope.region_id
    WHERE reign.trainer_id IS NOT NULL`,
  );

/** Who has been past qualifying in each region since the season began, which uses up their entry. */
export const findUsedEntries = (database: sqlite3.Database, seasonStart: string): Promise<TrainerRegion[]> =>
  queryAll(
    database,
    `SELECT DISTINCT member.trainer_id, tournament.region_id FROM tournament_event event
      JOIN tournament_template tournament ON tournament.id=event.template_id AND tournament.region_id IS NOT NULL
      JOIN stage_event stage ON stage.tournament_event_id=event.id
      JOIN stage_template template ON template.id=stage.stage_template_id AND template.stage_type<>'swiss'
      JOIN tournament_participant participant ON participant.stage_event_id=stage.id
      JOIN team_member member ON member.participant_id=participant.id
    WHERE substr(event.start_date,1,7)>=?`,
    [seasonStart.slice(0, 7)],
  );

/** Everyone signed up for championships of this season, with the dates. */
export const findSignups = (
  database: sqlite3.Database,
  seasonStart: string,
): Promise<{ trainer_id: number; event_id: number; region_id: number; start_date: string; end_date: string }[]> =>
  queryAll(
    database,
    `SELECT member.trainer_id, event.id AS event_id, tournament.region_id, event.start_date, event.end_date FROM tournament_event event
      JOIN tournament_template tournament ON tournament.id=event.template_id
      JOIN stage_event stage ON stage.tournament_event_id=event.id
      JOIN stage_template template ON template.id=stage.stage_template_id AND template.stage_type='swiss'
      JOIN tournament_participant participant ON participant.stage_event_id=stage.id
      JOIN team_member member ON member.participant_id=participant.id
    WHERE event.start_date>=?`,
    [seasonStart],
  );
