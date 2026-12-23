import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ReignDraft } from '../title-history/title-history.validation';
import { droppedInto, movedUp } from './tour-seat-moves';

const YEAR = 2031;
const TRAINER = 1;

/** A reign from years or exact dates, such as `2027` or `2031-12-19`. */
function reign(start: string, end: string | null, trainer = TRAINER): ReignDraft {
  const exact = (value: string): string => (value.length > 4 ? value : '');
  return {
    key: `${String(trainer)}:${start}-${end ?? ''}`,
    id: null,
    trainer_id: trainer,
    trainer_name: '',
    starts_on: exact(start),
    ends_on: end === null ? null : exact(end),
    source_ref: null,
    notes: null,
    starts_year: Number(start.slice(0, 4)),
    ...(end === null ? {} : { ends_year: Number(end.slice(0, 4)) }),
  };
}

describe('seats taken without a tour', () => {
  it('sees a beaten Champion drop into the Elite Four', () => {
    const elite = [reign('2021', '2027'), reign('2031', '2035')];
    assert.equal(droppedInto(elite[1], elite, [reign('2027', '2031-12-19')], YEAR), true);
  });

  it('keeps a seat won by someone else, or won back later the same year', () => {
    const title = [reign('2027', '2031-01-10')];
    const other = reign('2031', '2035', 2);
    const later = reign('2031-11-20', '2035');
    assert.equal(droppedInto(other, [other], title, YEAR), false);
    assert.equal(droppedInto(later, [later], title, YEAR), false);
  });

  it('orders a seat and a title that both fit inside one year', () => {
    const title = [reign('2031', '2031')];
    const brief = reign('2031', '2031');
    const after = reign('2031', '2035');
    assert.equal(droppedInto(brief, [brief, after], title, YEAR), false);
    assert.equal(droppedInto(after, [brief, after], title, YEAR), true);
    const earlier = reign('2026', '2031');
    assert.equal(droppedInto(brief, [earlier, brief], title, YEAR), true);
  });

  it('tells a promotion from a lost seat', () => {
    const title = [reign('2031-12-19', '2035')];
    assert.equal(movedUp(reign('2027', '2031-12-19'), title, YEAR), true);
    assert.equal(movedUp(reign('2027', '2031-06-01'), title, YEAR), false);
  });
});
