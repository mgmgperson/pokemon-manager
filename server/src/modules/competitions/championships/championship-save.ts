import { readFile } from 'fs/promises';
import { resolve } from 'path';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { finalizeStatement, prepareStatement, queryAll, runPrepared, runStatement } from '../../../infrastructure/database/sqlite';
import { RequestError } from '../../../infrastructure/http/request-error';
import { positiveIdSchema } from '../title-history/title-history.validation';
import { backUpBeforeBatch } from '../tours/tour-batch';
import { BRACKET_SIZE, isPlayable, type BracketMatch } from './championship-bracket';
import { entryProblem, readChampionshipContext } from './championship-draft';

// Saves drafted brackets. The 32 entrants belong to the round-of-32 stage and the later rounds'
// matches refer back to them; entrants and matches are stored in bracket order.

/** Trainers left in each round, with the badge for going out there. */
export const PLACES = [
  { left: 32, badge: 'top32' },
  { left: 16, badge: 'top16' },
  { left: 8, badge: 'top8' },
  { left: 4, badge: 'top4' },
  { left: 2, badge: 'finalist' },
];
const BADGE_NOTE = JSON.stringify({ source: 'championship-draft' });

const place = z.number().int().min(0).max(BRACKET_SIZE - 1);
const saveInput = z.strictObject({
  editions: z
    .array(
      z.strictObject({
        event_id: positiveIdSchema,
        trainer_ids: z.array(positiveIdSchema).length(BRACKET_SIZE),
        rounds: z
          .array(z.array(z.strictObject({ a: place, b: place, winner: place, loser_score: z.number().int().min(0).max(5) })))
          .length(PLACES.length),
      }),
    )
    .min(1)
    .max(5000),
});
type SavedEdition = z.infer<typeof saveInput>['editions'][number];

export interface ChampionshipSaveResult {
  saved: number;
  /** New backup, or null when today's was already made. */
  backup: string | null;
}

/**
 * Saves made before matches had scores get the current table the first time a bracket is saved or a day is played.
 * Their old one also referred to a field table that never existed, so it refused every match.
 */
export async function updateMatchTable(database: sqlite3.Database): Promise<void> {
  const columns = (await queryAll<{ name: string }>(database, 'PRAGMA table_info(match)')).map(({ name }) => name);
  if (columns.includes('score_a')) return;
  const schema = await readFile(resolve(__dirname, '../../../../../database/schema.sql'), 'utf8');
  const [current] = /CREATE TABLE match \([\s\S]*?\n\);/.exec(schema) ?? [];
  if (!current) throw new Error('The match table is missing from database/schema.sql');
  // Renaming the old table instead would take event_instance's reference to it along.
  await runStatement(database, current.replace('TABLE match', 'TABLE match_with_scores'));
  await runStatement(database, `INSERT INTO match_with_scores(${columns.join()}) SELECT ${columns.join()} FROM match`);
  await runStatement(database, 'DROP TABLE match');
  await runStatement(database, 'ALTER TABLE match_with_scores RENAME TO match');
}

/** Removes an edition's bracket and the badges that came with it; the winner's badge stays. */
async function removeBracket(database: sqlite3.Database, eventId: number): Promise<void> {
  const stages = 'SELECT id FROM stage_event WHERE tournament_event_id=?';
  await runStatement(database, `DELETE FROM match WHERE stage_event_id IN (${stages})`, [eventId]);
  await runStatement(
    database,
    `DELETE FROM team_member WHERE participant_id IN (SELECT id FROM tournament_participant WHERE stage_event_id IN (${stages}))`,
    [eventId],
  );
  await runStatement(database, `DELETE FROM tournament_participant WHERE stage_event_id IN (${stages})`, [eventId]);
  await runStatement(database, 'DELETE FROM stage_event WHERE tournament_event_id=?', [eventId]);
  await runStatement(database, 'DELETE FROM trainer_badge WHERE source_event_id=? AND notes=?', [eventId, BADGE_NOTE]);
}

const STATEMENTS = {
  stage: `INSERT INTO stage_event(tournament_event_id,stage_template_id,status)
    SELECT event.id, stage.id, 'complete' FROM tournament_event event
      JOIN stage_template stage ON stage.tournament_template_id=event.template_id
    WHERE event.id=? AND stage.stage_type='single_elim' AND stage.participants=?`,
  entrant: 'INSERT INTO tournament_participant(stage_event_id) VALUES(?)',
  member: 'INSERT INTO team_member(participant_id,trainer_id) VALUES(?,?)',
  match: `INSERT INTO match(stage_event_id,round,participant_a_id,participant_b_id,winner_id,score_a,score_b,scheduled_at)
    SELECT ?,1,?,?,?,?,?,start_date FROM tournament_event WHERE id=?`,
  // The badge sits beside the winner's: indigo_conf_winner, indigo_conf_top16.
  badge: `INSERT INTO trainer_badge(trainer_id,badge_id,awarded_at,source_event_id,notes)
    SELECT ?, badge.id, event.start_date, event.id, ? FROM tournament_event event
      JOIN trainer_badge won ON won.source_event_id=event.id
      JOIN badge winner ON winner.id=won.badge_id AND substr(winner.code,-7)='_winner'
      JOIN badge ON badge.code=substr(winner.code,1,length(winner.code)-6)||?
    WHERE event.id=?`,
};
type Insert = (statement: keyof typeof STATEMENTS, parameters: readonly unknown[]) => Promise<number>;

async function writeBracket(insert: Insert, { event_id: eventId, trainer_ids: trainerIds, rounds }: SavedEdition): Promise<void> {
  const stages: number[] = [];
  for (const { left } of PLACES) stages.push(await insert('stage', [eventId, left]));
  const entrants: number[] = [];
  for (const trainerId of trainerIds) {
    const entrant = await insert('entrant', [stages[0]]);
    await insert('member', [entrant, trainerId]);
    entrants.push(entrant);
  }
  for (const [index, round] of rounds.entries()) {
    for (const { a, b, winner, loser_score: score } of round) {
      const scores = winner === a ? [6, score] : [score, 6];
      await insert('match', [stages[index], entrants[a], entrants[b], entrants[winner], ...scores, eventId]);
      await insert('badge', [trainerIds[winner === a ? b : a], BADGE_NOTE, PLACES[index].badge, eventId]);
    }
  }
}

const winnerOf = ({ trainer_ids: trainerIds, rounds }: SavedEdition): number => trainerIds[rounds[PLACES.length - 1][0].winner];

function checkBrackets(editions: readonly SavedEdition[]): void {
  const wellFormed = editions.every(
    ({ trainer_ids: ids, rounds }) => new Set(ids).size === BRACKET_SIZE && isPlayable(rounds as BracketMatch[][]),
  );
  if (!wellFormed || new Set(editions.map((edition) => edition.event_id)).size !== editions.length)
    throw new RequestError(400, 'One of these brackets does not fit together. Draft again before saving.');
}

/** Saves every bracket or none, replacing those already there. Saved winners never change. */
export async function saveChampionships(selected: sqlite3.Database, value: unknown): Promise<ChampionshipSaveResult> {
  const { editions } = saveInput.parse(value);
  checkBrackets(editions);
  const backup = await backUpBeforeBatch(selected);
  await withSaveConnection(selected, true, async (database) => {
    const context = await readChampionshipContext(database);
    const problem = entryProblem(context, new Map(editions.map((edition) => [edition.event_id, edition.trainer_ids])));
    if (problem) throw new RequestError(409, problem);
    const winners = new Map(context.editions.map((edition) => [edition.id, edition.winner_id]));
    if (editions.some((edition) => winnerOf(edition) !== winners.get(edition.event_id)))
      throw new RequestError(409, 'A bracket does not end in its saved winner. Draft again before saving.');
    await updateMatchTable(database);
    for (const edition of editions) await removeBracket(database, edition.event_id);
    const statements = new Map<string, sqlite3.Statement>();
    try {
      for (const [name, sql] of Object.entries(STATEMENTS)) statements.set(name, await prepareStatement(database, sql));
      const insert: Insert = (name, parameters) => {
        const statement = statements.get(name);
        if (!statement) throw new Error(`Unknown statement ${name}`);
        return runPrepared(statement, parameters);
      };
      for (const edition of editions) await writeBracket(insert, edition);
    } finally {
      for (const statement of statements.values()) await finalizeStatement(statement);
    }
  });
  return { saved: editions.length, backup };
}
