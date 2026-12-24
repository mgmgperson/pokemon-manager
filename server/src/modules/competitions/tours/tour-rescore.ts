import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { addTourDays, generateTourRecord } from '../../../generators/tours/tourResults';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { knownTours } from './tour-known-tours';
import { persistTourRecord, readTourRecord, readTourState, type TourState } from './tour.repository';
import { buildTourReview } from './tour.review';
import type { TourRow } from './tour.types';
import type { TourBrief, TourDraft, TourRecord, TourScore } from './tour.validation';

const BATCH_SOURCE = 'batch';
const MAX_ATTEMPTS = 500;

export interface RescoredTour {
  before: TourRecord;
  after: TourRecord;
}

/** The author's written scores for a famous tour, from trainer A's side. */
function writtenSeries(state: TourState, { tour }: TourRecord): TourScore[] {
  const known = knownTours(state).tours.find(
    (entry) => entry.name === tour.nickname && entry.winnerId === tour.winner_id,
  );
  return (known?.series ?? []).map(([winner, loser], index) => ({
    ordinal: index + 1,
    wins_a: tour.winner_id === tour.trainer_a_id ? winner : loser,
    wins_b: tour.winner_id === tour.trainer_a_id ? loser : winner,
  }));
}

function rescoreBrief({ tour, stops }: TourRecord, locked: TourScore[], seed: string): TourBrief {
  return {
    ...tour,
    year: Number(tour.starts_on.slice(0, 4)),
    month: Number(tour.starts_on.slice(5, 7)),
    venue_ids: [],
    route: stops,
    locked_series: locked,
    generate_scores: true,
    seed,
  };
}

/** Title changes keep their last day, because reigns start and end on it; other tours keep their first. */
function redraw(state: TourState, before: TourRecord, brief: TourBrief): TourRecord {
  const draw = (startsOn: string): TourRecord =>
    generateTourRecord({ ...brief, starts_on: startsOn }, state.venues, state.title.gameDate, seededRandom(brief.seed));
  const { id, starts_on, ends_on, purpose, winner_id, trainer_b_id } = before.tour;
  let record = draw(starts_on);
  if (purpose === 'title' && winner_id === trainer_b_id && ends_on && record.tour.ends_on) {
    const extraDays = (Date.parse(record.tour.ends_on) - Date.parse(ends_on)) / 86_400_000;
    record = draw(addTourDays(starts_on, -extraDays));
  }
  return { ...record, tour: { ...record.tour, id } };
}

/** No trainer in two places, no new double booking of a stadium, and still in its agreed month. */
function fitsCalendar(state: TourState, before: TourRecord, { tour, stops }: TourRecord, anyMonth: boolean): boolean {
  const ends = tour.ends_on ?? tour.starts_on;
  const pair = new Set([tour.trainer_a_id, tour.trainer_b_id]);
  const overlaps = state.tours.some(
    (other) =>
      other.id !== tour.id &&
      (pair.has(other.trainer_a_id) || pair.has(other.trainer_b_id)) &&
      other.starts_on <= ends &&
      (other.ends_on ?? other.starts_on) >= tour.starts_on,
  );
  const booked = stops.some(
    (stop, index) =>
      stop.scheduled_on !== null &&
      stop.scheduled_on !== before.stops[index]?.scheduled_on &&
      state.bookings.some(
        (other) =>
          other.tour_id !== tour.id && other.stadium_id === stop.stadium_id && other.scheduled_on === stop.scheduled_on,
      ),
  );
  const month = (date: string | null): string | undefined => date?.slice(0, 7);
  const sameMonths =
    month(tour.starts_on) === month(before.tour.starts_on) && month(ends) === month(before.tour.ends_on);
  return !overlaps && !booked && (anyMonth || sameMonths);
}

function rescore(state: TourState, before: TourRecord, seed: string): TourRecord {
  const written = writtenSeries(state, before);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const after = redraw(state, before, rescoreBrief(before, written, `${seed}:${String(before.tour.id)}:${String(attempt)}`));
    const sameLength = written.length > 0 || after.series.length === before.series.length;
    if (sameLength && fitsCalendar(state, before, after, written.length > 0)) return after;
  }
  throw new Error(`Tour #${String(before.tour.id)} has no new result that fits its dates`);
}

/** Later tours must see this one's new dates and bookings. */
function rememberTour(state: TourState, row: TourRow, { tour, stops }: TourRecord): void {
  Object.assign(row, { starts_on: tour.starts_on, ends_on: tour.ends_on });
  state.bookings = [
    ...state.bookings.filter((booking) => booking.tour_id !== row.id),
    ...stops.flatMap(({ stadium_id, scheduled_on }) =>
      stadium_id !== null && scheduled_on !== null ? [{ tour_id: row.id, stadium_id, scheduled_on }] : [],
    ),
  ];
}

/**
 * Redraws the scores of every batch-generated tour, all or nothing. Trainers, winners, venues and
 * 2–0/2–1 results stay, except that famous tours take the author's written scores.
 */
export function rescoreGeneratedTours(selected: sqlite3.Database, seed: string): Promise<RescoredTour[]> {
  return withSaveConnection(selected, true, async (database) => {
    const state = await readTourState(database, null);
    const rescored: RescoredTour[] = [];
    for (const row of state.tours.filter((tour) => tour.source_ref?.startsWith(BATCH_SOURCE))) {
      const before = await readTourRecord(database, row, state.title);
      const after = rescore(state, before, seed);
      const draft: TourDraft = {
        version: 1,
        saveKey: state.title.saveKey,
        snapshot: state.snapshot,
        record: after,
        reigns: null,
        reign_links: [],
      };
      const { issues } = buildTourReview({ ...state, previous: before }, draft);
      if (issues.length) throw new Error(`Tour #${String(row.id)}: ${issues.map((issue) => issue.message).join('; ')}`);
      await persistTourRecord(database, draft);
      rememberTour(state, row, after);
      rescored.push({ before, after });
    }
    return rescored;
  });
}
