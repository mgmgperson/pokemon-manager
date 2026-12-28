import type sqlite3 from 'sqlite3';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';

// How good everyone was at each month's end: `trainer_month`, kept so a trainer's rise and fall can be shown later.

const prepareHistory = (database: sqlite3.Database): Promise<unknown> =>
  runStatement(
    database,
    `CREATE TABLE IF NOT EXISTS trainer_month (
      trainer_id INTEGER NOT NULL REFERENCES trainer(id),
      month INTEGER NOT NULL,
      overall INTEGER,
      pwtr INTEGER,
      rank INTEGER,
      PRIMARY KEY (trainer_id, month)
    ) WITHOUT ROWID`,
  );

/** Records every active trainer on the last day of a month. */
export async function saveMonth(database: sqlite3.Database, date: string): Promise<void> {
  await prepareHistory(database);
  await runStatement(
    database,
    `INSERT INTO trainer_month(trainer_id, month, overall, pwtr, rank)
    SELECT trainer.id, ?, latest.overall_rating, CAST(ROUND(trainer.pwtr_rating) AS INTEGER),
      CASE WHEN trainer.pwtr_rating IS NOT NULL THEN RANK() OVER (ORDER BY trainer.pwtr_rating DESC) END
    FROM trainer LEFT JOIN (
      SELECT trainer_id, overall_rating, ROW_NUMBER() OVER (PARTITION BY trainer_id ORDER BY year DESC, id DESC) AS age FROM rating
    ) latest ON latest.trainer_id = trainer.id AND latest.age = 1
    WHERE trainer.active_status = 1`,
    [Number(date.slice(0, 7).replace('-', ''))],
  );
}

export interface EarlierTrainer {
  month: number;
  overall: number;
  birthdate: string;
}

/** Everyone in the first month a save recorded; nobody before it has one. */
export async function findFirstMonth(database: sqlite3.Database): Promise<EarlierTrainer[]> {
  await prepareHistory(database);
  return queryAll(
    database,
    `SELECT record.month, record.overall, trainer.birthdate FROM trainer_month record JOIN trainer ON trainer.id = record.trainer_id
    WHERE record.month = (SELECT MIN(month) FROM trainer_month) AND record.overall IS NOT NULL AND trainer.birthdate IS NOT NULL`,
  );
}
