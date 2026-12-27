import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase, queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE, withTestSaveCopy } from '../../../testing/fixture';
import type { ReignDraft } from '../title-history/title-history.validation';
import { importPlannedTour } from './season-tour-import';
import { planBatchTours } from './season-tour-plan';
import { readPeople } from './season-tour-run';
import { readTourState } from './tour.repository';
import { applyTour, getTourContext, proposeTourTitleChange, reviewTour } from './tour.service';
import { draftTourYears } from './tour-years-draft';
import type { TourDraft } from './tour.validation';

const KANTO = 1;
const JOHTO = 2;
const HILDA_BEATS_DRAYDEN = 5;

async function trainerId(save: sqlite3.Database, fname: string, lname: string): Promise<number> {
  const row = await queryOne<{ id: number }>(save, 'SELECT id FROM trainer WHERE fname=? AND lname=?', [fname, lname]);
  assert.ok(row, `${fname} ${lname} is in the test save`);
  return row.id;
}

/** A challenger-win E4 tour for the first open Kanto 2030 seat, as the batch screen makes it. */
async function titleChangeDraft(save: sqlite3.Database): Promise<TourDraft> {
  const drafted = await draftTourYears(save, { from: 2030, to: 2030, region_id: KANTO });
  const first = drafted.flatMap((group) => group.tours).find((tour) => tour.kind === 'defence' && tour.scope.kind === 'elite_four');
  assert.ok(first?.holder, 'the test save has an open Kanto 2030 E4 challenge');
  const plan = planBatchTours(await readTourState(save, null), await readPeople(save), [
    {
      year: 2030,
      month: first.month,
      scope: first.scope,
      holderId: first.holder.id,
      challengerId: first.challenger.id,
      winnerId: first.challenger.id,
      hostRegionId: KANTO,
      strength: 'even',
      favoredId: null,
    },
  ]);
  const [planned] = plan.planned;
  assert.ok(planned, plan.skipped[0]?.reason);
  return (await importPlannedTour(save, planned, { apply: false })).draft;
}

/** A regional Champion losing the title, saved the way the batch screen makes it. */
async function championLoss(
  save: sqlite3.Database,
  { year, region, holder, challenger }: { year: number; region: number; holder: number; challenger: number },
): Promise<TourDraft> {
  const plan = planBatchTours(await readTourState(save, null), await readPeople(save), [
    {
      year,
      month: 9,
      scope: { kind: 'champion', region_id: region },
      holderId: holder,
      challengerId: challenger,
      winnerId: challenger,
      hostRegionId: region,
      strength: 'even',
      favoredId: null,
    },
  ]);
  const [planned] = plan.planned;
  assert.ok(planned, plan.skipped[0]?.reason);
  return (await importPlannedTour(save, planned, { apply: false })).draft;
}

/** The Elite Four reigns a tour starts for a trainer. */
function eliteSeatsTaken(draft: TourDraft, trainerId: number): ReignDraft[] {
  const elite = draft.reigns?.scopes.find((scope) => scope.kind === 'elite_four');
  const taken = new Set(
    draft.reign_links
      .filter((link) => link.scope.kind === 'elite_four' && link.role === 'acquisition')
      .map((link) => link.key),
  );
  return (elite?.reigns ?? []).filter((row) => row.trainer_id === trainerId && taken.has(row.key));
}

describe('a beaten Champion on the test save', { skip: needsTestSave() }, () => {
  let save: sqlite3.Database;
  before(async () => {
    save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
  });
  after(() => closeDatabase(save));

  it('takes the seat the new Champion leaves, even when the history stops before it', async () => {
    const drayden = 12;
    const { draft: saved } = await getTourContext(save, HILDA_BEATS_DRAYDEN);
    const draft = await proposeTourTitleChange(save, { draft: saved });
    const seats = eliteSeatsTaken(draft, drayden);
    assert.deepEqual(seats.map((row) => [row.starts_on, row.ends_on]), [[draft.record.tour.ends_on, null]]);
    assert.deepEqual((await reviewTour(save, draft)).issues, []);
  });

  it('dates the reign the history already lists', async () => {
    const [clair, lance] = [await trainerId(save, 'Clair', 'Fukari'), await trainerId(save, 'Lance', 'Fukari')];
    const draft = await championLoss(save, { year: 2027, region: JOHTO, holder: lance, challenger: clair });
    const seats = eliteSeatsTaken(draft, lance);
    assert.deepEqual(seats.map((row) => [row.starts_on, row.ends_year]), [[draft.record.tour.ends_on, 2031]]);
    assert.deepEqual((await reviewTour(save, draft)).issues, []);
  });

  it('gets no seat when the history gives it to someone else', async () => {
    const [green, red] = [await trainerId(save, 'Green', 'Kelso'), await trainerId(save, 'Red', 'Isamu')];
    const draft = await championLoss(save, { year: 2023, region: KANTO, holder: green, challenger: red });
    assert.deepEqual(eliteSeatsTaken(draft, green), []);
  });
});

describe('a title change on reigns already saved with exact dates', { skip: needsTestSave() }, () => {
  it('corrects them in place, links them to the tour and leaves the rest alone', () =>
    withTestSaveCopy(async (save) => {
      const { draft: saved } = await getTourContext(save, HILDA_BEATS_DRAYDEN);
      assert.ok(saved?.record.tour.ends_on);
      const { trainer_a_id: drayden, trainer_b_id: hilda, ends_on: lastDay } = saved.record.tour;
      const elder = (await queryAll<{ id: number }>(save, "SELECT id FROM trainer WHERE birthdate<'1980' LIMIT 1"))[0].id;
      const scopeId = async (kind: string): Promise<number> =>
        (await queryAll<{ id: number }>(save, 'SELECT id FROM title_scope WHERE kind=? AND region_id=?', [
          kind,
          saved.record.tour.contested_scope?.region_id,
        ]))[0].id;
      const [champion, elite] = [await scopeId('champion'), await scopeId('elite_four')];
      await runStatement(save, 'DELETE FROM tour_reign_draft');
      const timeline = [
        [champion, elder, '2000-01-01', '2001-01-01'],
        [champion, drayden, '2015-01-01', null],
        [elite, hilda, '2020-01-01', null],
      ];
      for (const reign of timeline)
        await runStatement(save, 'INSERT INTO title_reign(scope_id,trainer_id,starts_on,ends_on) VALUES (?,?,?,?)', reign);

      const { draft: current } = await getTourContext(save, HILDA_BEATS_DRAYDEN);
      const draft = await proposeTourTitleChange(save, { draft: { ...current, reigns: null, reign_links: [] } });
      const review = await reviewTour(save, draft);
      assert.deepEqual(review.issues, []);
      await applyTour(save, { draft: review.draft, nonce: review.nonce, token: review.token, confirm: true });

      const reigns = await queryAll<Record<string, unknown>>(
        save,
        `SELECT scope_id,trainer_id,starts_on,ends_on,acquisition_tour_id AS won,ending_tour_id AS lost FROM title_reign
          ORDER BY scope_id=${String(elite)},starts_on`,
      );
      assert.deepEqual(reigns.map((reign) => Object.values(reign)), [
        [...timeline[0], null, null],
        [champion, drayden, '2015-01-01', lastDay, null, HILDA_BEATS_DRAYDEN],
        [champion, hilda, lastDay, null, HILDA_BEATS_DRAYDEN, null],
        [elite, hilda, '2020-01-01', lastDay, null, HILDA_BEATS_DRAYDEN],
        [elite, drayden, lastDay, null, HILDA_BEATS_DRAYDEN, null],
      ]);
    }));
});

describe('tour review rules on the test save', { skip: needsTestSave() }, () => {
  let save: sqlite3.Database;
  let draft: TourDraft;
  const issuesOf = async (changed: TourDraft): Promise<string[]> =>
    (await reviewTour(save, changed)).issues.map((issue) => issue.message);

  before(async () => {
    save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
    draft = await titleChangeDraft(save);
  });
  after(() => closeDatabase(save));

  it('passes a generated title change', async () => {
    assert.equal(draft.reign_mode, 'unfinished');
    assert.deepEqual(await issuesOf(draft), []);
  });

  it('rejects a third battle on one day', async () => {
    const changed = structuredClone(draft);
    const [firstBattle, , third] = changed.record.battles;
    third.stop_ordinal = firstBattle.stop_ordinal;
    assert.ok(
      (await issuesOf(changed)).includes(
        'Battle date/slot violates the two-per-day cadence or series break.',
      ),
    );
  });

  it('rejects a battle won by someone outside the tour', async () => {
    const changed = structuredClone(draft);
    const [battle] = changed.record.battles;
    assert.ok(battle);
    battle.winner_id = changed.record.tour.trainer_a_id + changed.record.tour.trainer_b_id;
    assert.ok((await issuesOf(changed)).includes('Battle winner is not a tour participant.'));
  });

  it('keeps unrelated reigns out of unfinished tour history', async () => {
    const changed = structuredClone(draft);
    const scope = changed.reigns?.scopes[0];
    const [row] = scope?.reigns ?? [];
    assert.ok(scope && row);
    const { trainer_a_id: holder, trainer_b_id: challenger } = changed.record.tour;
    const outsider = holder + challenger;
    scope.reigns.push({ ...row, key: 'outsider', id: null, trainer_id: outsider });
    assert.ok(
      (await issuesOf(changed)).includes(
        'Only linked participant reigns belong in unfinished tour history.',
      ),
    );
  });
});
