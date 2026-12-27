import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { queryAll, runInTransaction, runStatement } from '../../../infrastructure/database/sqlite';
import { Fields } from '../../../reference-data/enums/fields';
import { needsTestSave, withTestSaveCopy } from '../../../testing/fixture';
import { loadTeams } from '../../battling/singles/singles-teams';
import { prepareProgress } from '../results/results.repository';
import { nextLuck, overallNextMonth, roomToGrow, spreadDice } from './growth-curve';
import { findRatingRows, findTeams, RATING_TABLES, type RatingRow, type RatingTable } from './growth.repository';
import { changeTrainers } from './growth.service';
import { growTrainers } from './monthly-growth';

const tables = Object.keys(RATING_TABLES) as RatingTable[];
const ratingsOf = async (save: sqlite3.Database, ids: readonly number[]) => Promise.all(tables.map((table) => findRatingRows(save, table, ids)));

async function strengths(save: sqlite3.Database, ids: readonly number[]): Promise<Map<number, number>> {
  const teams = await loadTeams(save, ids, { field: Fields.NEUTRAL, rules: { teamSize: 6, legendaryLimit: 0 } });
  return new Map([...teams].map(([id, team]) => [id, team.reduce((sum, { power }) => sum + power, 0)]));
}

/** Grows one trainer in ten, which is enough and much faster, and says how they were before. */
async function growSome(save: sqlite3.Database) {
  await runStatement(save, 'UPDATE trainer SET active_status = 0 WHERE id % 10 <> 0');
  await prepareProgress(save);
  const ids = (await queryAll<{ id: number }>(save, 'SELECT id FROM trainer WHERE active_status = 1 ORDER BY id')).map(({ id }) => id);
  const before = { strengths: await strengths(save, ids), ratings: await ratingsOf(save, ids), teams: await findTeams(save, ids) };
  await runInTransaction(save, () => growTrainers(save, '2036-08-31', 7));
  return { ids, before, ratings: await ratingsOf(save, ids), teams: await findTeams(save, ids) };
}

describe('monthly growth', () => {
  it('lets some very good teenagers make it, few fizzle out, and good training help', () => {
    const grownUp = (training: number): number[] =>
      Array.from({ length: 1500 }, (_, child) => {
        const random = seededRandom(`child ${String(child)}`);
        let [overall, luck] = [82, spreadDice(random)];
        for (let month = 0; month < 144; month++) {
          luck = nextLuck(luck, random);
          overall = overallNextMonth({ age: 18 + month / 12, overall, luck, training, conditioning: 0 });
        }
        return overall;
      });
    const share = (adults: readonly number[], matches: (overall: number) => boolean): number => adults.filter(matches).length / adults.length;
    const [poor, ordinary, good] = [-1, 0, 1].map(grownUp);
    const stars = share(ordinary, (overall) => overall >= 85);
    const fizzled = share(ordinary, (overall) => overall < 70);
    assert.ok(stars > 0.12 && stars < 0.4, String(stars));
    assert.ok(fizzled > 0.01 && fizzled < 0.2, String(fizzled));
    assert.ok(share(good, (overall) => overall >= 85) > stars && share(poor, (overall) => overall >= 85) < stars);
  });

  it('lets only a trusted ace pass level 100', () => {
    assert.equal(roomToGrow({ level: 100, yearsAsAce: null }, 95), 0);
    assert.ok(roomToGrow({ level: 95, yearsAsAce: null }, 95) < roomToGrow({ level: 80, yearsAsAce: null }, 95));
    assert.ok(roomToGrow({ level: 100, yearsAsAce: 10 }, 95) > roomToGrow({ level: 100, yearsAsAce: 10 }, 75));
  });

  describe('on a save', { skip: needsTestSave() }, () => {
    it('makes nobody weaker who grew, takes no levels, and gives the same month again', () =>
      withTestSaveCopy(async (save) => {
        const { ids, before, ratings, teams } = await growSome(save);
        const now = await strengths(save, ids);
        const overall = new Map(before.ratings[0].map((row) => [row.trainer_id, row.ratings.overall_rating ?? 0]));
        const grew = ratings[0].filter((row) => (row.ratings.overall_rating ?? 0) > (overall.get(row.trainer_id) ?? 0)).map((row) => row.trainer_id);
        assert.ok(grew.length > 20);
        for (const id of grew) assert.ok((now.get(id) ?? 0) > (before.strengths.get(id) ?? 0), String(id));
        const levels = new Map([...teams.values()].flat().map(({ id, level }) => [id, level]));
        for (const { id, level } of [...before.teams.values()].flat()) assert.ok((levels.get(id) ?? 0) >= level, String(id));
        assert.ok(levels.size > [...before.teams.values()].flat().length);

        await withTestSaveCopy(async (other) => {
          const again = await growSome(other);
          assert.deepEqual([again.ratings, again.teams], [ratings, teams]);
        });
      }));

    it('gives a trainer who rises and falls back their old ratings, even the ones at 99', () =>
      withTestSaveCopy(async (save) => {
        const top = await queryAll<{ id: number }>(save, 'SELECT id FROM trainer WHERE active_status = 1 ORDER BY pwtr_rating DESC LIMIT 30');
        const ids = top.map(({ id }) => id);
        const before = await ratingsOf(save, ids);
        const teams = await findTeams(save, ids);
        const move = (points: number, aboveBest?: Awaited<ReturnType<typeof changeTrainers>>) =>
          changeTrainers(save, ids.map((id) => ({ trainer_id: id, points, team: teams.get(id) ?? [], levels: new Map(), aboveBest: aboveBest?.get(id) })));
        await move(-3, await move(3));
        const after = await ratingsOf(save, ids);
        // Growth itself never takes overall past 99, so leave out whoever would have been.
        const near = new Set(before[0].filter(({ ratings }) => (ratings.overall_rating ?? 0) > 96).map((row) => row.trainer_id));
        const kept = (rows: RatingRow[]): RatingRow[] => rows.filter((row) => !near.has(row.trainer_id));
        assert.ok(before.flat().some(({ ratings }) => Object.values(ratings).includes(99)));
        assert.deepEqual(after.map(kept), before.map(kept));
      }));
  });
});
