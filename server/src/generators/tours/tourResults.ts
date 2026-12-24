import type { TourCalendarDay, TourVenue } from '../../modules/competitions/tours/tour.types';
import type {
  TourBattleDraft,
  TourBrief,
  TourRecord,
  TourScore,
  TourStopDraft,
} from '../../modules/competitions/tours/tour.validation';
import { generateTourBattleScores } from './tourBattleScores';
import { pickWeighted } from './tourRandom';

// Chance that each side wins on a field they picked (author, change 024). The neutral decider
// falls halfway between the two, so an even matchup is a coin flip there.
const PICKED_FIELD_WINS = {
  even: { favored: 0.8, other: 0.8 },
  slight: { favored: 0.85, other: 0.72 },
  clear: { favored: 0.89, other: 0.62 },
  overwhelming: { favored: 0.93, other: 0.48 },
} as const;
const PICKED_BATTLES = 8;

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

/** One way a series can play out: who wins each battle, in order, and how likely that is. */
export interface SeriesPlay {
  score: TourScore;
  /** True where trainer A wins the battle. */
  battles: boolean[];
  weight: number;
}

/** Trainer A's chance in each battle: picks go 1-2-1-2, then 1-2-2-1 in a third series. */
function battleChances(brief: SeriesBrief, ordinal: number, aPicksFirst: boolean): number[] {
  const wins = PICKED_FIELD_WINS[brief.relative_strength];
  const aFavored = brief.favored_trainer_id === brief.trainer_a_id;
  const onOwnPick = aFavored ? wins.favored : wins.other;
  const onTheirPick = 1 - (aFavored ? wins.other : wins.favored);
  const openerPicks = ordinal === 3 ? [true, false, false, true] : [true, false, true, false];
  const picked = Array.from({ length: PICKED_BATTLES }, (_, index) =>
    openerPicks[index % 4] === aPicksFirst ? onOwnPick : onTheirPick,
  );
  return [...picked, (onOwnPick + onTheirPick) / 2];
}

/** Every way one series can play out, narrowed to an authored score. */
function seriesPlays(
  brief: SeriesBrief,
  ordinal: number,
  aPicksFirst: boolean,
): SeriesPlay[] {
  const chances = battleChances(brief, ordinal, aPicksFirst);
  const locked = brief.locked_series[ordinal - 1];
  const plays: SeriesPlay[] = [];
  const play = (battles: boolean[], winsA: number, weight: number): void => {
    const winsB = battles.length - winsA;
    if (winsA < 5 && winsB < 5) {
      const chanceA = chances[battles.length];
      play([...battles, true], winsA + 1, weight * chanceA);
      play([...battles, false], winsA, weight * (1 - chanceA));
      return;
    }
    const matchesLock =
      !locked ||
      (locked.ordinal === ordinal && locked.wins_a === winsA && locked.wins_b === winsB);
    if (matchesLock)
      plays.push({ score: { ordinal, wins_a: winsA, wins_b: winsB }, battles, weight });
  };
  play([], 0, 1);
  return plays;
}

const playsWonBy = (plays: readonly SeriesPlay[], wonByA: boolean): SeriesPlay[] =>
  plays.filter((play) => (play.score.wins_a === 5) === wonByA);

const totalWeight = (plays: readonly SeriesPlay[]): number =>
  plays.reduce((sum, play) => sum + play.weight, 0);

interface TourShape {
  /** Whether trainer A wins each series. */
  seriesWonByA: boolean[];
  weight: number;
}

/** The legal 2–0 and 2–1 results for the desired winner, by how likely the series make them. */
function tourShapes(
  brief: SeriesBrief,
  desiredA: boolean,
  plays: readonly SeriesPlay[][],
): TourShape[] {
  const shapes = [
    [desiredA, desiredA],
    [desiredA, !desiredA, desiredA],
    [!desiredA, desiredA, desiredA],
  ];
  return shapes
    .filter((shape) => !brief.locked_series.slice(shape.length).some(Boolean))
    .map((seriesWonByA) => ({
      seriesWonByA,
      weight: seriesWonByA.reduce(
        (weight, wonByA, index) => weight * totalWeight(playsWonBy(plays[index], wonByA)),
        1,
      ),
    }));
}

/** Plays out a tour that ends with the chosen winner and matches the authored series. */
export function generateTourSeries(brief: SeriesBrief, random: () => number): SeriesPlay[] {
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
  const aOpens = random() < 0.5;
  const plays = [1, 2, 3].map((ordinal) =>
    seriesPlays(brief, ordinal, ordinal === 2 ? !aOpens : aOpens),
  );
  const shape = pickWeighted(tourShapes(brief, desiredA, plays), (entry) => entry.weight, random);
  if (!shape) throw new Error('No legal tour outcome matches these locks and the chosen winner');
  return shape.seriesWonByA.flatMap((wonByA, index) => {
    const play = pickWeighted(playsWonBy(plays[index], wonByA), (entry) => entry.weight, random);
    return play ? [play] : [];
  });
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

function generateBattles(
  brief: TourBrief,
  plays: readonly SeriesPlay[],
  calendar: readonly TourCalendarDay[],
  random: () => number,
): TourBattleDraft[] {
  return plays.flatMap(({ score, battles }) =>
    battles.map((wonByA, index) => {
      const winner = wonByA ? brief.trainer_a_id : brief.trainer_b_id;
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
  const plays = generateTourSeries(brief, random);
  const series = plays.map((play) => play.score);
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
  const battles = generateBattles(brief, plays, calendar, random);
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
