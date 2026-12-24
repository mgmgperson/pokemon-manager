import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { importPlannedTour } from './season-tour-import';
import { planBatchTours } from './season-tour-plan';
import { readPeople } from './season-tour-run';
import { readTourState } from './tour.repository';
import { reviewTour } from './tour.service';
import { draftTourYears } from './tour-years-draft';
import type { TourDraft } from './tour.validation';

const KANTO = 1;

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
