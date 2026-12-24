import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import sqlite3 from 'sqlite3';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { needsTestSave, TEST_SAVE } from '../../../testing/fixture';
import { continuityProblems, wonConferenceBefore, type LinedUpTour } from './tour-continuity';
import { readParticipation, type TourParticipation } from './tour-matchups';
import { readTourState, type TourState } from './tour.repository';
import { draftYears, type DraftGroup } from './tour-years-draft';

const YEARS = { from: 2022, to: 2030, recentWinners: true };
const KANTO = 1;

const linedUp = (groups: readonly DraftGroup[]): LinedUpTour[] =>
  groups.flatMap(({ year, tours }) =>
    tours.flatMap(({ include, holder, challenger, kind, scope, month }) =>
      include && holder
        ? [{ year, month, scope, holderId: holder.id, challengerId: challenger.id, winnerId: kind === 'change' ? challenger.id : holder.id }]
        : [],
    ),
  );

describe('drafting years on the test save', { skip: needsTestSave() }, () => {
  let state: TourState;
  let groups: DraftGroup[];
  let given: DraftGroup[];
  let participation: TourParticipation[];

  before(async () => {
    const save = await openDatabase(TEST_SAVE, sqlite3.OPEN_READONLY);
    try {
      state = await readTourState(save, null);
      participation = await readParticipation(save, state.title.gameDate);
      groups = draftYears(state, participation, YEARS);
      given = draftYears(state, participation, { from: 2017, to: 2021, recentWinners: false });
    } finally {
      await closeDatabase(save);
    }
  });

  it('drafts Kanto 2022-2024', (t) => {
    const lines = groups
      .filter((group) => group.region_id === KANTO && group.year <= 2024)
      .flatMap((group) =>
        group.tours.map((tour) =>
          [group.year, tour.month, tour.label, tour.holder?.name ?? '-', tour.kind, tour.challenger.name, tour.check ?? ''].join(' | '),
        ),
      );
    t.assert.snapshot(lines);
  });

  it('keeps every seat consistent with the reign history', () => {
    assert.deepEqual(continuityProblems(state, linedUp(groups), participation), []);
  });

  it('lets only past winners of the region\'s conference challenge its Elite Four', () => {
    const defences = linedUp([...given, ...groups]).filter((tour) => tour.winnerId === tour.holderId && tour.scope.kind === 'elite_four');
    assert.ok(defences.length > 0);
    const unqualified = defences.filter((tour) => !wonConferenceBefore(participation, tour.challengerId, tour.scope.region_id, tour));
    assert.deepEqual(unqualified, []);

    const outsider = state.title.trainers.find((trainer) => !participation.some((row) => row.trainer_id === trainer.id));
    assert.ok(outsider);
    const [found] = continuityProblems(state, [{ ...defences[0], challengerId: outsider.id }], participation);
    assert.match(found.reason, /has not won the .+ conference/);
  });

  it('does not let a challenger return to a seat the next year', () => {
    const defences = groups.flatMap(({ year, tours }) => tours.filter((tour) => tour.kind === 'defence').map((tour) => ({ year, tour })));
    const repeats = defences.filter(({ year, tour }) =>
      defences.some((other) => other.year === year + 1 && other.tour.label === tour.label && other.tour.challenger.id === tour.challenger.id),
    );
    assert.deepEqual(repeats, []);
  });

  it('keeps to the tours and absences in the author\'s notes', () => {
    const lines = groups.flatMap(({ year, tours }) =>
      tours
        .filter((tour) => tour.challenger.reason.includes('Greatest Matches'))
        .map((tour) => [year, tour.month, tour.label, tour.kind, tour.holder?.name, tour.challenger.name].join(' | ')),
    );
    assert.deepEqual(lines, [
      '2025 | 12 | Kanto Champion | change | Red Isamu | Green Kelso',
      '2026 | 5 | Grand Champion | change | Cynthia Shirona | Green Kelso',
      '2026 | 9 | Grand Champion | change | Green Kelso | Cynthia Shirona',
      '2027 | 8 | Johto Champion | change | Lance Fukari | Clair Fukari',
      '2028 | 7 | Grand Champion | defence | Cynthia Shirona | Green Kelso',
    ]);
    const in2024 = groups.filter((group) => group.year === 2024).flatMap((group) => group.tours);
    assert.ok(in2024.every((tour) => tour.challenger.name !== 'Green Kelso' && tour.holder?.name !== 'Green Kelso'));
  });

  it('leaves seats taken without a tour unticked', () => {
    const lines = given.flatMap(({ year, tours }) =>
      tours
        .filter((tour) => ['Diantha Carnet', 'Phoebe Fuyou', 'Owen Birch'].includes(tour.challenger.name) && tour.kind === 'change')
        .map((tour) => [year, tour.label, tour.holder?.name ?? '-', tour.challenger.name, tour.include].join(' | ')),
    );
    assert.ok(lines.includes('2017 | Kalos Champion | - | Diantha Carnet | false'));
    assert.ok(lines.includes('2021 | Hoenn E4 | - | Phoebe Fuyou | false'));
    assert.ok(lines.includes('2021 | Hoenn E4 | Steven Stone | Owen Birch | true'));
  });

  it('gives a new holder time before the first defence', () => {
    const monthsIn = ({ year, month }: LinedUpTour): number => year * 12 + month;
    const seat = ({ scope }: LinedUpTour): string => `${scope.kind}:${String(scope.region_id)}`;
    const tours = linedUp(groups);
    const rushed = tours
      .filter((win) => win.winnerId === win.challengerId)
      .flatMap((win) =>
        tours.filter((next) => {
          const since = monthsIn(next) - monthsIn(win);
          return next.winnerId === next.holderId && next.holderId === win.winnerId && seat(next) === seat(win) && since >= 0 && since < 3;
        }),
      );
    assert.deepEqual(rushed, []);
  });

  it('reports a holder defending after losing the seat', () => {
    const tours = linedUp(groups);
    const loss = tours.find((tour) => tour.winnerId === tour.challengerId && tour.month < 12);
    assert.ok(loss);
    const late = { ...loss, month: 12, challengerId: tours[0].challengerId, winnerId: loss.holderId };
    const [found] = continuityProblems(state, [...tours, late], participation).filter((entry) => entry.index === tours.length);
    assert.match(found.reason, /does not hold this seat that month/);
  });
});
