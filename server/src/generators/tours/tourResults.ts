import type {
  TourBrief,
  TourCalendarDay,
  TourRecord,
  TourScore,
  TourVenue,
} from '../../modules/competitions/tours/tour.types';
import { generateTourBattleScores } from './tourBattleScores';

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

function weighted<T>(choices: Array<{ value: T; weight: number }>, random: () => number): T {
  const total = choices.reduce((sum, choice) => sum + choice.weight, 0);
  if (!choices.length || !Number.isFinite(total) || total <= 0)
    throw new Error('No legal tour outcome matches these locks and the chosen winner');
  let draw = random() * total;
  for (const choice of choices) {
    draw -= choice.weight;
    if (draw < 0) return choice.value;
  }
  return choices[choices.length - 1].value;
}

function seriesWeight(score: TourScore, probabilityA: number): number {
  const winnerA = score.wins_a === 5;
  const loserWins = winnerA ? score.wins_b : score.wins_a;
  let combinations = 1;
  for (let index = 1; index <= loserWins; index += 1) combinations *= (4 + index) / index;
  const winnerProbability = winnerA ? probabilityA : 1 - probabilityA;
  return combinations * winnerProbability ** 5 * (1 - winnerProbability) ** loserWins;
}

export function generateTourSeries(
  brief: Pick<
    TourBrief,
    | 'trainer_a_id'
    | 'trainer_b_id'
    | 'winner_id'
    | 'purpose'
    | 'relative_strength'
    | 'favored_trainer_id'
    | 'locked_series'
  >,
  random: () => number,
): TourScore[] {
  if (
    brief.trainer_a_id === brief.trainer_b_id ||
    (brief.winner_id !== null &&
      ![brief.trainer_a_id, brief.trainer_b_id].includes(brief.winner_id))
  )
    throw new Error('Choose two different participants and a winner from that pair');
  const desiredA =
    (brief.winner_id ?? (brief.purpose === 'title' ? brief.trainer_a_id : null)) ===
    brief.trainer_a_id;
  if (brief.winner_id === null && brief.purpose !== 'title')
    throw new Error('Choose a winner; friendlies and Cups have no inferred incumbent');
  const favoredProbability = { even: 0.5, slight: 0.55, clear: 0.65, overwhelming: 0.8 }[
    brief.relative_strength
  ];
  const probabilityA =
    brief.favored_trainer_id === brief.trainer_b_id ? 1 - favoredProbability : favoredProbability;
  const outcomes: Array<{ value: TourScore[]; weight: number }> = [];
  function enumerate(scores: TourScore[], winsA: number, winsB: number, weight: number): void {
    if (winsA === 2 || winsB === 2) {
      if ((winsA === 2) === desiredA && !brief.locked_series.slice(scores.length).some(Boolean))
        outcomes.push({ value: scores, weight });
      return;
    }
    const ordinal = scores.length + 1;
    const locked = brief.locked_series[ordinal - 1];
    for (const winnerA of [true, false])
      for (let loser = 0; loser < 5; loser += 1) {
        const score = { ordinal, wins_a: winnerA ? 5 : loser, wins_b: winnerA ? loser : 5 };
        if (
          locked &&
          (locked.ordinal !== ordinal ||
            locked.wins_a !== score.wins_a ||
            locked.wins_b !== score.wins_b)
        )
          continue;
        enumerate(
          [...scores, score],
          winsA + Number(winnerA),
          winsB + Number(!winnerA),
          weight * seriesWeight(score, probabilityA),
        );
      }
  }
  enumerate([], 0, 0, 1);
  return weighted(outcomes, random);
}

export function generateTourRecord(
  brief: TourBrief,
  venues: readonly TourVenue[],
  latestDate: string,
  random: () => number,
): TourRecord {
  const series = generateTourSeries(brief, random);
  const duration = tourCalendar('2000-01-01', series).length;
  const monthStart = `${String(brief.year).padStart(4, '0')}-${String(brief.month).padStart(2, '0')}-01`;
  let startsOn = brief.starts_on;
  if (startsOn === null) {
    const monthEnd = new Date(`${monthStart}T00:00:00Z`);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
    monthEnd.setUTCDate(0);
    const lastDate =
      monthEnd.toISOString().slice(0, 10) < latestDate
        ? monthEnd.toISOString().slice(0, 10)
        : latestDate;
    const availableDays =
      Math.floor(
        (Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${monthStart}T00:00:00Z`)) / 86400000,
      ) + 1;
    if (availableDays < duration)
      throw new Error(
        'The requested month/save date cannot fit this tour; choose another month or an explicit start date',
      );
    startsOn = addTourDays(monthStart, Math.floor(random() * (availableDays - duration + 1)));
  }
  const calendar = tourCalendar(startsOn, series);
  const playedDays = calendar.filter((day) => day.stop_ordinal !== null);
  const fixtures =
    brief.route ??
    brief.venue_ids.map((id, index) => {
      const venue = venues.find((venue) => venue.id === id);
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
  if (fixtures.length < playedDays.length)
    throw new Error(
      `This result needs ${playedDays.length} playing-day venues; supply more ordered fixtures (15 covers the full potential tour)`,
    );
  const stops = fixtures.map((stop, index) => ({
    ...stop,
    ordinal: index + 1,
    scheduled_on: playedDays[index]?.date ?? null,
  }));
  const battles: TourRecord['battles'] = [];
  for (const score of series) {
    const winnerA = score.wins_a === 5;
    const beforeFinal = [
      ...(Array(score.wins_a - Number(winnerA)).fill(brief.trainer_a_id) as number[]),
      ...(Array(score.wins_b - Number(!winnerA)).fill(brief.trainer_b_id) as number[]),
    ];
    for (let index = beforeFinal.length - 1; index > 0; index -= 1) {
      const selected = Math.floor(random() * (index + 1));
      [beforeFinal[index], beforeFinal[selected]] = [beforeFinal[selected], beforeFinal[index]];
    }
    const winners = [...beforeFinal, winnerA ? brief.trainer_a_id : brief.trainer_b_id];
    winners.forEach((winner, index) => {
      const day = calendar.find(
        (day) =>
          day.series_ordinal === score.ordinal &&
          day.games.some((game) => game.ordinal === index + 1),
      )!;
      const slot = day.games.find((game) => game.ordinal === index + 1)!.daily_slot;
      const scores = brief.generate_scores ? generateTourBattleScores(brief, winner, random) : null;
      battles.push({
        series_ordinal: score.ordinal,
        stop_ordinal: day.stop_ordinal!,
        ordinal: index + 1,
        daily_slot: slot,
        winner_id: winner,
        score_a: scores?.score_a ?? null,
        score_b: scores?.score_b ?? null,
        source: 'generated',
      });
    });
  }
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
      ends_on: calendar[calendar.length - 1].date,
      winner_id: brief.winner_id ?? brief.trainer_a_id,
      series_best_of: 3,
      battle_best_of: 9,
      relative_strength: brief.relative_strength,
      favored_trainer_id: brief.favored_trainer_id,
      parent_stage_event_id: brief.parent_stage_event_id,
      participant_a_id: brief.participant_a_id,
      participant_b_id: brief.participant_b_id,
      round: brief.round,
      group_label: brief.group_label,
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
