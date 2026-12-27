import type sqlite3 from 'sqlite3';
import { queryAll, runStatement } from '../../../infrastructure/database/sqlite';
import { RATING_MAP } from '../../../reference-data/conversions/conversions';
import { ageOn } from '../championships/championship-signups';
import { findWorldClock } from '../day/day.repository';
import { trainerName } from '../names';
import { findTeams } from './growth.repository';
import { changeTrainers } from './growth.service';
import { childhoodGap, LEVELS_PER_POINT } from './typical';

// Puts today's children where their age belongs, once. They were all generated as good as adults, so
// without this they would grow into a world of stars.

/** The best children are special and keep most of what they have: half the drop at 78, a fifth at 82. */
const SPARED = { overall: 78, spread: 3 };
/** Less than this rounds away. */
const SMALLEST_DROP = 0.5;

export interface LoweredTrainer {
  id: number;
  name: string;
  region: string;
  age: number;
  championships: number;
  overall: number;
  /** Overall points and PWTR they lose. */
  points: number;
  pwtr: number;
  pwtrLost: number;
}

/** The PWTR that goes with an overall rating, read from the table that gave everyone theirs. */
function pwtrFor(overall: number): number {
  const above = RATING_MAP.findLastIndex(([, rating]) => rating >= overall);
  const [highPwtr, high] = RATING_MAP[Math.max(0, above)];
  const [lowPwtr, low] = RATING_MAP[Math.min(RATING_MAP.length - 1, above + 1)];
  return high === low ? highPwtr : lowPwtr + ((overall - low) / (high - low)) * (highPwtr - lowPwtr);
}

const pointsLost = (age: number, overall: number): number =>
  childhoodGap(age) / (1 + Math.exp((overall - SPARED.overall) / SPARED.spread));

/** Everyone who starts lower, best PWTR first. Reads only. */
export async function planYoungerTrainers(database: sqlite3.Database): Promise<LoweredTrainer[]> {
  const clock = await findWorldClock(database);
  if (!clock) throw new Error('This save has no date');
  const trainers = await queryAll<{ id: number; name: string; region: string; birthdate: string; pwtr: number; overall: number; championships: number }>(
    database,
    `SELECT trainer.id, ${trainerName('trainer')} AS name, region.name AS region, trainer.birthdate, trainer.pwtr_rating AS pwtr, latest.overall_rating AS overall,
      (SELECT COUNT(*) FROM trainer_badge award JOIN badge ON badge.id = award.badge_id AND substr(badge.code, -7) = '_winner'
        WHERE award.trainer_id = trainer.id) AS championships
    FROM trainer JOIN region ON region.id = trainer.region_id JOIN (
      SELECT trainer_id, overall_rating, ROW_NUMBER() OVER (PARTITION BY trainer_id ORDER BY year DESC, id DESC) AS age FROM rating
    ) latest ON latest.trainer_id = trainer.id AND latest.age = 1
    WHERE trainer.active_status = 1 AND trainer.birthdate IS NOT NULL AND trainer.pwtr_rating IS NOT NULL
    ORDER BY trainer.pwtr_rating DESC, trainer.id`,
  );
  return trainers
    .map(({ birthdate, ...trainer }) => {
      const age = ageOn(birthdate, clock.date);
      const points = pointsLost(age, trainer.overall);
      return { ...trainer, age, points, pwtrLost: pwtrFor(trainer.overall) - pwtrFor(trainer.overall - points) };
    })
    .filter(({ points }) => points >= SMALLEST_DROP);
}

const HEADS = ['Id', 'Name', 'Region', 'Age', 'Championships won', 'Overall before', 'Overall after', 'PWTR before', 'PWTR after', 'Pokemon levels'];

/** The list as a spreadsheet file. The same save always gives the same text. */
export function youngerTrainersCsv(lowered: readonly LoweredTrainer[]): string {
  const rows = lowered.map(({ id, name, region, age, championships, overall, points, pwtr, pwtrLost }) => [
    id, `"${name.replaceAll('"', '""')}"`, region, Math.floor(age), championships, overall, Math.round(overall - points),
    Math.round(pwtr), Math.round(pwtr - pwtrLost), Math.round(-points * LEVELS_PER_POINT),
  ]);
  return [HEADS, ...rows].map((cells) => `${cells.join(',')}\n`).join('');
}

/** A child's best PWTR so far moves with them, and so does the rank it would have given. */
async function lowerPwtr(database: sqlite3.Database, lowered: readonly LoweredTrainer[]): Promise<void> {
  const list = JSON.stringify(lowered.map(({ id, pwtrLost }) => ({ id, pwtrLost })));
  await runStatement(
    database,
    `UPDATE trainer SET pwtr_rating = pwtr_rating - (lost.value ->> 'pwtrLost'), peak_rating = peak_rating - (lost.value ->> 'pwtrLost')
    FROM json_each(?) lost WHERE trainer.id = lost.value ->> 'id'`,
    [list],
  );
  await runStatement(
    database,
    `UPDATE trainer SET peak_rank = MAX(peak_rank,
      1 + (SELECT COUNT(*) FROM trainer other WHERE other.active_status = 1 AND other.pwtr_rating > trainer.peak_rating))
    WHERE id IN (SELECT value ->> 'id' FROM json_each(?))`,
    [list],
  );
}

/** Lowers exactly the reviewed list, or nothing when the save no longer gives that list. Run it inside a transaction. */
export async function lowerYoungerTrainers(database: sqlite3.Database, reviewedCsv: string): Promise<LoweredTrainer[]> {
  const lowered = await planYoungerTrainers(database);
  if (youngerTrainersCsv(lowered) !== reviewedCsv) throw new Error('The save no longer matches this list. Was it already applied? Nothing was changed.');
  const teams = await findTeams(database, lowered.map(({ id }) => id));
  await changeTrainers(
    database,
    lowered.map(({ id, points }) => {
      const team = teams.get(id) ?? [];
      const levels = new Map(team.map((one) => [one.id, Math.max(one.level_met_at ?? 1, Math.round(one.level - points * LEVELS_PER_POINT))]));
      return { trainer_id: id, points: -points, team, levels };
    }),
  );
  await lowerPwtr(database, lowered);
  return lowered;
}
