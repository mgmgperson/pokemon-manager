import type sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import type { BattleSide, PokemonOutcome } from '../../../engines/battling/battle-engine';
import type { Fields } from '../../../reference-data/enums/fields';
import { curve } from '../growth/typical';
import type { PwtrRecord } from './pwtr';

/** Rated matches everyone is taken to have played before the simulation, enough for a settled rating. */
const SETTLED_MATCHES = 60;
/** Joined in 2036, so most of its trainers have hardly played rated matches. */
const NEW_REGION = 'Archenland';
/** About rank 200. Someone from there with a PWTR this high mostly earned it in real matches, in the PPL for example. */
const EARNED = { rating: 3850, spread: 60 };

/** Rated matches a trainer starts the simulation with. */
function settledMatches({ region, rating }: { region: string | null; rating: number | null }): number {
  if (region !== NEW_REGION) return SETTLED_MATCHES;
  return Math.round(SETTLED_MATCHES * curve(((rating ?? 0) - EARNED.rating) / EARNED.spread));
}

/**
 * Adds the table that carries matches played and form from day to day. Everyone starts settled except most
 * trainers of the region that has only just joined; anyone added later has no row and starts new.
 */
export async function prepareProgress(database: sqlite3.Database): Promise<void> {
  if (await queryOne(database, "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='trainer_progress'")) return;
  await runStatement(
    database,
    `CREATE TABLE trainer_progress (
      trainer_id INTEGER PRIMARY KEY REFERENCES trainer(id),
      rated_matches INTEGER NOT NULL DEFAULT 0,
      form REAL NOT NULL DEFAULT 0
    )`,
  );
  const trainers = await queryAll<{ id: number; region: string | null; rating: number | null }>(
    database,
    'SELECT trainer.id, region.name AS region, trainer.pwtr_rating AS rating FROM trainer LEFT JOIN region ON region.id = trainer.region_id',
  );
  await runStatement(
    database,
    "INSERT INTO trainer_progress(trainer_id, rated_matches) SELECT value ->> 'id', value ->> 'matches' FROM json_each(?)",
    [JSON.stringify(trainers.map((trainer) => ({ id: trainer.id, matches: settledMatches(trainer) })))],
  );
}

export interface MatchScore {
  id: number;
  /** The winner's place in the bracket, not their trainer. */
  winnerId: number;
  score: readonly [number, number];
  field: Fields;
}

export async function saveMatchScores(database: sqlite3.Database, matches: readonly MatchScore[]): Promise<void> {
  await runStatement(
    database,
    `UPDATE match SET winner_id = played.value ->> 'winnerId', score_a = played.value ->> '$.score[0]',
      score_b = played.value ->> '$.score[1]', field_id = played.value ->> 'field'
    FROM json_each(?) played WHERE match.id = played.value ->> 'id'`,
    [JSON.stringify(matches)],
  );
}

/** Keeps who knocked out whom, in order, for a match's page. */
export async function saveKnockouts(
  database: sqlite3.Database,
  matches: readonly { id: number; knockouts: readonly (readonly [number, number])[] }[],
): Promise<void> {
  await runStatement(database, 'CREATE TABLE IF NOT EXISTS match_knockouts (match_id INTEGER PRIMARY KEY REFERENCES match(id), log TEXT NOT NULL)');
  await runStatement(
    database,
    `INSERT INTO match_knockouts(match_id, log) SELECT value ->> 'id', value -> 'knockouts' FROM json_each(?)`,
    [JSON.stringify(matches.map(({ id, knockouts }) => ({ id, knockouts })))],
  );
}

/** Adds columns that a later part of the simulation keeps for each trainer, to a save that lacks them. */
export async function addProgressColumns(database: sqlite3.Database, added: Readonly<Record<string, string>>): Promise<void> {
  const columns = new Set((await queryAll<{ name: string }>(database, 'PRAGMA table_info(trainer_progress)')).map(({ name }) => name));
  for (const [name, type] of Object.entries(added))
    if (!columns.has(name)) await runStatement(database, `ALTER TABLE trainer_progress ADD COLUMN ${name} ${type}`);
}

/** Adds to the career totals of every Pokemon that left its ball. */
export async function addPokemonTotals(
  database: sqlite3.Database,
  battles: readonly { winner: BattleSide; pokemon: readonly [readonly PokemonOutcome[], readonly PokemonOutcome[]] }[],
): Promise<void> {
  const played = battles.flatMap(({ winner, pokemon }) =>
    pokemon.flatMap((team, side) =>
      team.filter((member) => member.played).map(({ id, hp, knockouts }) => ({ id, won: side === winner, knockouts, fainted: hp === 0 })),
    ),
  );
  await runStatement(
    database,
    `UPDATE pokemon SET
      battles_won = COALESCE(battles_won, 0) + today.won, battles_lost = COALESCE(battles_lost, 0) + today.battles - today.won,
      kills = COALESCE(kills, 0) + today.knockouts, deaths = COALESCE(deaths, 0) + today.fainted
    FROM (
      SELECT value ->> 'id' AS id, COUNT(*) AS battles, SUM(value ->> 'won') AS won,
        SUM(value ->> 'knockouts') AS knockouts, SUM(value ->> 'fainted') AS fainted
      FROM json_each(?) GROUP BY 1
    ) today WHERE pokemon.id = today.id`,
    [JSON.stringify(played)],
  );
}

export async function findPwtrRecords(database: sqlite3.Database, trainerIds: readonly number[]): Promise<Map<number, PwtrRecord>> {
  const rows = await queryAll<PwtrRecord & { id: number }>(
    database,
    `SELECT trainer.id, trainer.pwtr_rating AS rating, COALESCE(progress.rated_matches, 0) AS matches, COALESCE(progress.form, 0) AS form
    FROM trainer LEFT JOIN trainer_progress progress ON progress.trainer_id = trainer.id
    WHERE trainer.pwtr_rating IS NOT NULL AND trainer.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(trainerIds)],
  );
  return new Map(rows.map(({ id, ...record }) => [id, record]));
}

export async function savePwtrRecords(database: sqlite3.Database, records: ReadonlyMap<number, PwtrRecord>): Promise<void> {
  const changed = [JSON.stringify([...records].map(([id, { rating, matches, form }]) => ({ id, rating, matches, form })))];
  await runStatement(
    database,
    `UPDATE trainer SET pwtr_rating = changed.value ->> 'rating' FROM json_each(?) changed WHERE trainer.id = changed.value ->> 'id'`,
    changed,
  );
  await runStatement(
    database,
    `INSERT INTO trainer_progress(trainer_id, rated_matches, form)
    SELECT value ->> 'id', value ->> 'matches', value ->> 'form' FROM json_each(?) WHERE true
    ON CONFLICT(trainer_id) DO UPDATE SET rated_matches = excluded.rated_matches, form = excluded.form`,
    changed,
  );
}

/** Raises career bests. Rank is the live order of PWTR among active trainers. */
export async function raisePeaks(database: sqlite3.Database): Promise<void> {
  await runStatement(
    database,
    `UPDATE trainer SET
      peak_rating = MAX(COALESCE(peak_rating, trainer.pwtr_rating), trainer.pwtr_rating),
      peak_rank = MIN(COALESCE(peak_rank, live.rank), live.rank)
    FROM (SELECT id, RANK() OVER (ORDER BY pwtr_rating DESC) AS rank FROM trainer WHERE active_status = 1) live
    WHERE live.id = trainer.id AND trainer.pwtr_rating IS NOT NULL
      AND (trainer.pwtr_rating > COALESCE(trainer.peak_rating, 0) OR trainer.peak_rank IS NULL OR live.rank < trainer.peak_rank)`,
  );
}
