import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TitleKind } from './title-history.types';
import {
  holdersOn,
  projectionIssues,
  timelineIssues,
  type ScopedReign,
} from './title-history.validation';

const KANTO = 1;
let nextId = 1;

function reign(
  kind: TitleKind,
  trainer: number,
  [startsOn, endsOn]: [string, string | null],
): ScopedReign {
  nextId += 1;
  return {
    kind,
    region_id: kind === 'grand_champion' ? null : KANTO,
    reign: {
      id: nextId,
      scope_id: 0,
      trainer_id: trainer,
      starts_on: startsOn,
      ends_on: endsOn,
      acquisition_tour_id: null,
      ending_tour_id: null,
      source_ref: null,
      notes: null,
    },
  };
}

const messages = (timelines: ScopedReign[]): string[] =>
  timelineIssues(timelines).map((issue) => issue.message);

describe('title reign rules', () => {
  it('allows four E4 members at once', () => {
    const seats = [1, 2, 3, 4].map((trainer) =>
      reign('elite_four', trainer, ['2030-01-01', null]),
    );
    assert.deepEqual(messages(seats), []);
  });

  it('rejects a fifth E4 member', () => {
    const seats = [1, 2, 3, 4, 5].map((trainer) =>
      reign('elite_four', trainer, ['2030-01-01', null]),
    );
    assert.deepEqual(messages(seats), ['Title capacity exceeded on 2030-01-01.']);
  });

  it('holds one Champion and one Grand Champion at a time', () => {
    for (const kind of ['champion', 'grand_champion'] as const) {
      const two = [reign(kind, 1, ['2030-01-01', null]), reign(kind, 2, ['2030-06-01', null])];
      assert.deepEqual(messages(two), ['Title capacity exceeded on 2030-06-01.']);
    }
  });

  it('hands a seat over on the same day', () => {
    const handover = [
      reign('champion', 1, ['2030-01-01', '2030-06-01']),
      reign('champion', 2, ['2030-06-01', null]),
    ];
    assert.deepEqual(messages(handover), []);
  });

  it("rejects one trainer's overlapping reigns in a scope", () => {
    const overlapping = [
      reign('elite_four', 1, ['2030-01-01', '2030-12-01']),
      reign('elite_four', 1, ['2030-06-01', null]),
    ];
    assert.deepEqual(messages(overlapping), ['Trainer #1 has overlapping reigns.']);
  });

  it('rejects holding Champion and E4 in one region at once', () => {
    const both = [
      reign('champion', 1, ['2030-01-01', null]),
      reign('elite_four', 1, ['2030-06-01', null]),
    ];
    assert.deepEqual(messages(both), [
      'Trainer #1 overlaps Champion and E4 in the same region.',
    ]);
  });

  it('allows moving from E4 to Champion on the same day', () => {
    const promotion = [
      reign('elite_four', 1, ['2029-01-01', '2030-01-01']),
      reign('champion', 1, ['2030-01-01', null]),
    ];
    assert.deepEqual(messages(promotion), []);
  });

  it('applies capacity to the current holders too', () => {
    const issues = projectionIssues([
      { kind: 'elite_four', region_id: KANTO, trainers: [1, 2, 3, 4, 5] },
      { kind: 'champion', region_id: KANTO, trainers: [5] },
    ]).map((issue) => issue.message);
    assert.deepEqual(issues, [
      'Current title capacity would be exceeded.',
      'Current Champion/E4 holders conflict. Reconcile both scopes in this batch.',
    ]);
  });

  it('counts a reign as held from its start day, not on its end day', () => {
    const rows = [
      reign('elite_four', 2, ['2030-01-01', '2030-06-01']).reign,
      reign('elite_four', 1, ['2030-06-01', null]).reign,
    ];
    assert.deepEqual(holdersOn(rows, '2030-05-31'), [2]);
    assert.deepEqual(holdersOn(rows, '2030-06-01'), [1]);
  });
});
