import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TourVenue } from '../../modules/competitions/tours/tour.types';
import type { TourBrief, TourRecord } from '../../modules/competitions/tours/tour.validation';
import { seededRandom } from '../locationPopulationGenerator';
import { addTourDays, generateTourRecord, generateTourSeries } from './tourResults';

const HOLDER = 10;
const CHALLENGER = 20;
const VENUES: TourVenue[] = Array.from({ length: 15 }, (_, index) => ({
  id: index + 1,
  name: `Stadium ${String(index + 1)}`,
  capacity: 40000 + index * 1000,
  city_name: `City ${String(index + 1)}`,
  region_id: 1,
  city_id: index + 1,
  x_coordinate: index,
  y_coordinate: index,
  population: 1000000,
}));

function brief(overrides: Partial<TourBrief>): TourBrief {
  return {
    trainer_a_id: HOLDER,
    trainer_b_id: CHALLENGER,
    host_region_id: 1,
    purpose: 'title',
    contested_scope: { kind: 'champion', region_id: 1 },
    winner_id: null,
    relative_strength: 'even',
    favored_trainer_id: null,
    parent_stage_event_id: null,
    participant_a_id: null,
    participant_b_id: null,
    round: null,
    group_label: null,
    nickname: null,
    source_ref: null,
    notes: null,
    year: 2031,
    month: 6,
    starts_on: null,
    venue_ids: VENUES.map((venue) => venue.id),
    locked_series: [],
    generate_scores: true,
    seed: 'test',
    ...overrides,
  };
}

const generate = (value: TourBrief): TourRecord =>
  generateTourRecord(value, VENUES, '2099-12-31', seededRandom(value.seed));

const BRIEFS: Record<string, TourBrief> = {
  'title defence, even': brief({ seed: 'defence' }),
  'title change, clear favourite challenger': brief({
    seed: 'change',
    winner_id: CHALLENGER,
    relative_strength: 'clear',
    favored_trainer_id: CHALLENGER,
  }),
  'friendly, overwhelming upset': brief({
    seed: 'friendly',
    purpose: 'friendly',
    contested_scope: null,
    winner_id: CHALLENGER,
    relative_strength: 'overwhelming',
    favored_trainer_id: HOLDER,
  }),
};

describe('tour generation snapshots', () => {
  for (const [name, value] of Object.entries(BRIEFS)) {
    it(name, (t) => {
      t.assert.snapshot(generate(value));
    });
  }
});

/** The date each battle is played, from its stop's scheduled day. */
function battleDates(record: TourRecord): string[] {
  return record.battles.map((battle) => {
    const date = record.stops[battle.stop_ordinal - 1]?.scheduled_on;
    assert.ok(date, `battle at stop ${String(battle.stop_ordinal)} has no date`);
    return date;
  });
}

function checkSeries(record: TourRecord, winnerId: number): void {
  const won = (side: 'a' | 'b') =>
    record.series.filter((score) => (side === 'a' ? score.wins_a : score.wins_b) === 5).length;
  for (const score of record.series) {
    assert.ok((score.wins_a === 5) !== (score.wins_b === 5), 'a series ends when one side reaches 5 wins');
    const battles = record.battles.filter((battle) => battle.series_ordinal === score.ordinal);
    assert.equal(battles.length, score.wins_a + score.wins_b);
    assert.equal(battles.filter((battle) => battle.winner_id === HOLDER).length, score.wins_a);
    const seriesWinner = score.wins_a === 5 ? HOLDER : CHALLENGER;
    assert.equal(battles.at(-1)?.winner_id, seriesWinner, 'the last battle clinches the series');
  }
  assert.equal(Math.max(won('a'), won('b')), 2, 'the tour is best of three series');
  assert.equal(won(winnerId === HOLDER ? 'a' : 'b'), 2, 'the chosen winner takes the tour');
  assert.equal(record.tour.winner_id, winnerId);
}

function checkCalendar(record: TourRecord): void {
  const dates = battleDates(record);
  const perDay = new Map<string, number>();
  for (const date of dates) perDay.set(date, (perDay.get(date) ?? 0) + 1);
  assert.ok([...perDay.values()].every((count) => count <= 2), 'at most two battles a day');
  assert.equal(record.battles[0]?.daily_slot, 1);
  for (let index = 1; index < record.battles.length; index += 1) {
    const [previous, battle] = [record.battles[index - 1], record.battles[index]];
    const [previousDate, date] = [dates[index - 1], dates[index]];
    const sameDay = previousDate === date;
    assert.equal(battle.daily_slot, sameDay ? 2 : 1);
    const gap = previous.series_ordinal === battle.series_ordinal ? 1 : 2;
    if (!sameDay) assert.equal(date, addTourDays(previousDate, gap), 'one rest day between series only');
  }
  assert.equal(record.tour.starts_on, dates[0]);
  assert.equal(record.tour.ends_on, dates.at(-1));
}

function checkScores(record: TourRecord): void {
  for (const battle of record.battles) {
    const winnerScore = battle.winner_id === HOLDER ? battle.score_a : battle.score_b;
    const loserScore = battle.winner_id === HOLDER ? battle.score_b : battle.score_a;
    assert.equal(winnerScore, 6, 'the battle winner keeps all six Pokemon counted');
    assert.ok(loserScore !== null && loserScore < 6);
  }
}

describe('tour rules hold for any seed', () => {
  const strengths = ['even', 'slight', 'clear', 'overwhelming'] as const;
  for (const strength of strengths) {
    it(`${strength} strength`, () => {
      for (let index = 0; index < 50; index += 1) {
        const winnerId = index % 2 === 0 ? HOLDER : CHALLENGER;
        const record = generate(
          brief({
            seed: `${strength}-${String(index)}`,
            winner_id: winnerId,
            relative_strength: strength,
            favored_trainer_id: strength === 'even' ? null : HOLDER,
          }),
        );
        checkSeries(record, winnerId);
        checkCalendar(record);
        checkScores(record);
        assert.ok(record.tour.starts_on.startsWith('2031-06'), 'the tour starts in the requested month');
      }
    });
  }

  it('a title tour without a chosen winner is a defence', () => {
    for (let index = 0; index < 20; index += 1) {
      checkSeries(generate(brief({ seed: `defence-${String(index)}` })), HOLDER);
    }
  });

  it('even trainers mostly win their own picks, so about a third of series go 5-4', () => {
    const random = seededRandom('even series');
    const losses = Array.from({ length: 1000 }, () => generateTourSeries(brief({}), random))
      .flat()
      .map(({ score }) => Math.min(score.wins_a, score.wins_b));
    const share = (wins: number): number => losses.filter((lost) => lost === wins).length / losses.length;
    assert.ok(share(4) > 0.31 && share(4) < 0.41, `5-4 share ${String(share(4))}`);
    assert.ok(share(0) < 0.06, `5-0 share ${String(share(0))}`);
  });

  it('keeps authored series scores', () => {
    const locked = [[3, 5], [5, 4], [5, 4]].map(([wins_a, wins_b], index) => ({ ordinal: index + 1, wins_a, wins_b }));
    const plays = generateTourSeries(brief({ locked_series: locked }), seededRandom('locked'));
    assert.deepEqual(plays.map((play) => play.score), locked);
  });

  it('the same seed gives the same tour', () => {
    assert.deepEqual(generate(brief({ seed: 'repeat' })), generate(brief({ seed: 'repeat' })));
  });
});
