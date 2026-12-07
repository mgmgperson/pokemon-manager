import type { TourCalendarDay, TourVenue } from '../../modules/competitions/tours/tour.types';
import type {
  TourBattleDraft,
  TourBrief,
  TourRecord,
  TourScore,
  TourStopDraft,
} from '../../modules/competitions/tours/tour.validation';
import { generateTourBattleScores } from './tourBattleScores';
import { pickWeighted, shuffleInPlace } from './tourRandom';

const FAVORED_WIN_PROBABILITY = {
  even: 0.5,
  slight: 0.55,
  clear: 0.65,
  overwhelming: 0.8,
} as const;

export function addTourDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function tourCalendar(startsOn: string, series: readonly TourScore[]): TourCalendarDay[] {
  const calendar: TourCalendarDay[] = [];
  let stop = 0;
  for (let index = 0; index < series.length; index += 1) {
    const score = series[index];
    const total = score.wins_a + score.wins_b;
    for (let ordinal = 1; ordinal <= total; ordinal += 2) {
      calendar.push({
        date: addTourDays(startsOn, calendar.length),
        day: calendar.length + 1,
        stop_ordinal: ++stop,
        series_ordinal: score.ordinal,
        games: [
          { ordinal, daily_slot: 1 },
          ...(ordinal < total ? [{ ordinal: ordinal + 1, daily_slot: 2 as const }] : []),
        ],
      });
    }
    if (index < series.length - 1)
      calendar.push({
        date: addTourDays(startsOn, calendar.length),
        day: calendar.length + 1,
        stop_ordinal: null,
        series_ordinal: null,
        games: [],
      });
  }
  return calendar;
}

/** The playing day and daily slot of a series game, if the calendar schedules it. */
export function findTourGame(
  calendar: readonly TourCalendarDay[],
  seriesOrdinal: number,
  ordinal: number,
): { day: TourCalendarDay; stopOrdinal: number; slot: 1 | 2 } | undefined {
  for (const day of calendar) {
    const game = day.games.find((entry) => entry.ordinal === ordinal);
    if (day.series_ordinal === seriesOrdinal && game && day.stop_ordinal !== null) {
      return { day, stopOrdinal: day.stop_ordinal, slot: game.daily_slot };
    }
  }
  return undefined;
}

function seriesWeight(score: TourScore, probabilityA: number): number {
  const winnerA = score.wins_a === 5;
  const loserWins = winnerA ? score.wins_b : score.wins_a;
  let combinations = 1;
  for (let index = 1; index <= loserWins; index += 1) combinations *= (4 + index) / index;
  const winnerProbability = winnerA ? probabilityA : 1 - probabilityA;
  return combinations * winnerProbability ** 5 * (1 - winnerProbability) ** loserWins;
}

type SeriesBrief = Pick<
  TourBrief,
  | 'trainer_a_id'
  | 'trainer_b_id'
  | 'winner_id'
  | 'purpose'
  | 'relative_strength'
  | 'favored_trainer_id'
  | 'locked_series'
>;

interface SeriesOutcome {
  series: TourScore[];
  weight: number;
}

const LOSER_WINS = [0, 1, 2, 3, 4] as const;

/** The possible results of one series, in draw order, narrowed to an authored lock. */
function seriesScores(ordinal: number, locked: TourScore | null | undefined): TourScore[] {
  const scores = [true, false].flatMap((winnerA) =>
    LOSER_WINS.map((loser) => ({
      ordinal,
      wins_a: winnerA ? 5 : loser,
      wins_b: winnerA ? loser : 5,
    })),
  );
  if (!locked) return scores;
  return scores.filter(
    (score) =>
      locked.ordinal === ordinal &&
      locked.wins_a === score.wins_a &&
      locked.wins_b === score.wins_b,
  );
}

/** Every legal 2–0/2–1 series sequence that matches the locks and the desired winner. */
function seriesOutcomes(
  brief: SeriesBrief,
  desiredA: boolean,
  probabilityA: number,
): SeriesOutcome[] {
  const outcomes: SeriesOutcome[] = [];
  const extend = (series: TourScore[], winsA: number, winsB: number, weight: number): void => {
    if (winsA === 2 || winsB === 2) {
      const unusedLocks = brief.locked_series.slice(series.length).some(Boolean);
      if ((winsA === 2) === desiredA && !unusedLocks) outcomes.push({ series, weight });
      return;
    }
    const ordinal = series.length + 1;
    for (const score of seriesScores(ordinal, brief.locked_series[ordinal - 1])) {
      const winnerA = score.wins_a === 5;
      extend(
        [...series, score],
        winsA + Number(winnerA),
        winsB + Number(!winnerA),
        weight * seriesWeight(score, probabilityA),
      );
    }
  };
  extend([], 0, 0, 1);
  return outcomes;
}

export function generateTourSeries(brief: SeriesBrief, random: () => number): TourScore[] {
  const pair = [brief.trainer_a_id, brief.trainer_b_id];
  if (
    brief.trainer_a_id === brief.trainer_b_id ||
    (brief.winner_id !== null && !pair.includes(brief.winner_id))
  ) {
    throw new Error('Choose two different participants and a winner from that pair');
  }
  // A title tour without a chosen winner is a defense: the incumbent (A) wins.
  const desiredA =
    (brief.winner_id ?? (brief.purpose === 'title' ? brief.trainer_a_id : null)) ===
    brief.trainer_a_id;
  if (brief.winner_id === null && brief.purpose !== 'title') {
    throw new Error('Choose a winner; friendlies have no inferred incumbent');
  }
  const favored = FAVORED_WIN_PROBABILITY[brief.relative_strength];
  const probabilityA = brief.favored_trainer_id === brief.trainer_b_id ? 1 - favored : favored;
  const chosen = pickWeighted(
    seriesOutcomes(brief, desiredA, probabilityA),
    (outcome) => outcome.weight,
    random,
  );
  if (!chosen) throw new Error('No legal tour outcome matches these locks and the chosen winner');
  return chosen.series;
}

function tourStart(
  brief: TourBrief,
  duration: number,
  latestDate: string,
  random: () => number,
): string {
  if (brief.starts_on !== null) return brief.starts_on;
  const monthStart = `${String(brief.year).padStart(4, '0')}-${String(brief.month).padStart(2, '0')}-01`;
  const monthEnd = new Date(`${monthStart}T00:00:00Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
  monthEnd.setUTCDate(0);
  const monthLast = monthEnd.toISOString().slice(0, 10);
  const lastDate = monthLast < latestDate ? monthLast : latestDate;
  const availableDays =
    Math.floor(
      (Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${monthStart}T00:00:00Z`)) / 86400000,
    ) + 1;
  if (availableDays < duration) {
    throw new Error(
      'The requested month/save date cannot fit this tour; choose another month or an explicit start date',
    );
  }
  return addTourDays(monthStart, Math.floor(random() * (availableDays - duration + 1)));
}

function venueFixtures(brief: TourBrief, venues: readonly TourVenue[]): TourStopDraft[] {
  if (brief.route) return brief.route;
  return brief.venue_ids.map((id, index) => {
    const venue = venues.find((entry) => entry.id === id);
    if (!venue) throw new Error(`Unknown venue #${id}`);
    return {
      ordinal: index + 1,
      stadium_id: id,
      scheduled_on: null,
      venue_name: venue.name,
      city_name: venue.city_name,
      capacity: venue.capacity,
    };
  });
}

/** Battle winners of one series in play order: shuffled non-clinching wins, then the clinch. */
function seriesWinners(brief: TourBrief, score: TourScore, random: () => number): number[] {
  const winnerA = score.wins_a === 5;
  const beforeFinal = [
    ...Array<number>(score.wins_a - Number(winnerA)).fill(brief.trainer_a_id),
    ...Array<number>(score.wins_b - Number(!winnerA)).fill(brief.trainer_b_id),
  ];
  return [
    ...shuffleInPlace(beforeFinal, random),
    winnerA ? brief.trainer_a_id : brief.trainer_b_id,
  ];
}

function generateBattles(
  brief: TourBrief,
  series: readonly TourScore[],
  calendar: readonly TourCalendarDay[],
  random: () => number,
): TourBattleDraft[] {
  return series.flatMap((score) =>
    seriesWinners(brief, score, random).map((winner, index) => {
      const game = findTourGame(calendar, score.ordinal, index + 1);
      if (!game) throw new Error('Tour calendar is missing a series game');
      const scores = brief.generate_scores ? generateTourBattleScores(brief, winner, random) : null;
      return {
        series_ordinal: score.ordinal,
        stop_ordinal: game.stopOrdinal,
        ordinal: index + 1,
        daily_slot: game.slot,
        winner_id: winner,
        score_a: scores?.score_a ?? null,
        score_b: scores?.score_b ?? null,
        source: 'generated' as const,
      };
    }),
  );
}

export function generateTourRecord(
  brief: TourBrief,
  venues: readonly TourVenue[],
  latestDate: string,
  random: () => number,
): TourRecord {
  const series = generateTourSeries(brief, random);
  const startsOn = tourStart(brief, tourCalendar('2000-01-01', series).length, latestDate, random);
  const calendar = tourCalendar(startsOn, series);
  const playedDays = calendar.filter((day) => day.stop_ordinal !== null);
  const fixtures = venueFixtures(brief, venues);
  if (fixtures.length < playedDays.length) {
    throw new Error(
      `This result needs ${playedDays.length} playing-day venues; supply more ordered fixtures (15 covers the full potential tour)`,
    );
  }
  const stops = fixtures.map((stop, index) => ({
    ...stop,
    ordinal: index + 1,
    scheduled_on: playedDays[index]?.date ?? null,
  }));
  const battles = generateBattles(brief, series, calendar, random);
  const lastDay = calendar.at(-1);
  if (!lastDay) throw new Error('A tour needs at least one playing day');
  return {
    tour: {
      id: null,
      trainer_a_id: brief.trainer_a_id,
      trainer_b_id: brief.trainer_b_id,
      host_region_id: brief.host_region_id,
      purpose: brief.purpose,
      contested_scope: brief.contested_scope,
      status: 'completed',
      starts_on: startsOn,
      ends_on: lastDay.date,
      winner_id: brief.winner_id ?? brief.trainer_a_id,
      series_best_of: 3,
      battle_best_of: 9,
      relative_strength: brief.relative_strength,
      favored_trainer_id: brief.favored_trainer_id,
      parent_stage_event_id: null,
      participant_a_id: null,
      participant_b_id: null,
      round: null,
      group_label: null,
      nickname: brief.nickname,
      source_ref: brief.source_ref,
      notes: brief.notes,
    },
    series: series.map((score, index) => ({
      ...score,
      source: brief.locked_series[index] ? 'authored' : 'generated',
    })),
    stops,
    battles,
    dates_source: brief.starts_on === null ? 'generated' : 'authored',
  };
}
