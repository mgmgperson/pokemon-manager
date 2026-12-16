import { RequestError } from '../../../infrastructure/http/request-error';
import { tourCalendar } from '../../../generators/tours/tourResults';
import { validateTourVenueProposals } from '../../../generators/tours/tourPath';
import { findTrainer, isAvailableScope } from '../title-history/title-history.lookup';
import { isTitleDate } from '../title-history/title-history.validation';
import type { TourState } from './tour.repository';
import { reviewReignLinks, reviewTourReigns } from './tour-reign-review';
import type { TourCalendarDay, TourIssue, TourReviewBody } from './tour.types';
import type {
  TourBattleDraft,
  TourDraft,
  TourMetadata,
  TourStopDraft,
  TourVenueProposal,
} from './tour.validation';

export interface TourReviewContext {
  state: TourState;
  draft: TourDraft;
  tour: TourMetadata;
  participants: number[];
  calendar: TourCalendarDay[];
  issues: TourIssue[];
  warnings: string[];
  issue: (field: string, message: string) => void;
}

interface StopVenue {
  name: string;
  capacity: number | null;
  city_name: string;
  region_id: number;
}

const ALOLA_FIRST_ALTAR = 'Altar of the Sunne';
const ALOLA_FINAL_ALTAR = 'Altar of the Moone';

const isParticipant = (review: TourReviewContext, id: number | null): boolean =>
  id !== null && review.participants.includes(id);

const validDateBy = (date: string | null, today: string): boolean =>
  date !== null && isTitleDate(date) && date <= today;

function reviewVenueProposals(review: TourReviewContext): void {
  const { draft, state, tour } = review;
  const proposals = draft.new_venues ?? [];
  for (const message of validateTourVenueProposals(
    proposals,
    state.venueCities,
    tour.host_region_id,
  )) {
    review.issue('new_venues', message);
  }
  for (const proposal of proposals) {
    const used = draft.record.stops.some(
      (stop) => stop.stadium_id === null && stop.venue_key === proposal.key,
    );
    if (!used)
      review.issue('new_venues', 'Only new venues used by this reviewed itinerary may be created.');
    review.warnings.push(
      `CREATE stadium: ${proposal.name}, ${proposal.capacity.toLocaleString()} seats, city #${proposal.city_id}. This is a new world record, not an existing venue.`,
    );
  }
}

function reviewParticipants(review: TourReviewContext): void {
  const { tour, state } = review;
  if (tour.trainer_a_id === tour.trainer_b_id) {
    review.issue('record.tour.trainer_b_id', 'A tour needs two different trainers.');
  }
  for (const id of review.participants) {
    const birthdate = findTrainer(state.title, id)?.birthdate;
    if (birthdate === undefined)
      review.issue('record.tour.trainer_a_id', `Unknown trainer #${id}.`);
    else if (birthdate && isTitleDate(birthdate) && birthdate > tour.starts_on) {
      review.issue(
        'record.tour.starts_on',
        `Trainer #${id} was not born at the start of this tour.`,
      );
    }
  }
}

function reviewTourFields(review: TourReviewContext): void {
  const { tour, state } = review;
  const today = state.title.gameDate;
  const evenStrength = tour.relative_strength === 'even';
  const favored = tour.favored_trainer_id;
  const failures: [boolean, string, string][] = [
    [tour.id !== null && !state.previous, 'record.tour.id', 'The tour to edit no longer exists.'],
    [
      !state.title.regions.some((region) => region.id === tour.host_region_id),
      'record.tour.host_region_id',
      'Unknown hosting region.',
    ],
    [
      tour.status !== 'completed',
      'record.tour.status',
      'This editor saves completed historical tours, not a future simulation run.',
    ],
    [
      !isParticipant(review, tour.winner_id),
      'record.tour.winner_id',
      'Choose one of the two participants as the fixed winner.',
    ],
    [
      !validDateBy(tour.starts_on, today),
      'record.tour.starts_on',
      'Start date must be valid and not after the save date.',
    ],
    [
      !validDateBy(tour.ends_on, today),
      'record.tour.ends_on',
      'End date must be valid and not after the save date.',
    ],
    [
      evenStrength !== (favored === null) || (favored !== null && !isParticipant(review, favored)),
      'record.tour.favored_trainer_id',
      'Even strength has no favored trainer; other strengths must favor a participant.',
    ],
    [
      (tour.purpose === 'title') !== (tour.contested_scope !== null),
      'record.tour.contested_scope',
      'Only title tours have a contested title scope.',
    ],
    [
      tour.contested_scope !== null && !isAvailableScope(state.title, tour.contested_scope),
      'record.tour.contested_scope',
      'Unknown title scope.',
    ],
  ];
  for (const [failed, field, message] of failures) if (failed) review.issue(field, message);
}

/** True when the series form a legal 2–0 or 2–1 tour won by the fixed winner. */
function reviewSeries(review: TourReviewContext): boolean {
  const { tour } = review;
  const { series } = review.draft.record;
  const wins = { a: 0, b: 0 };
  let valid = series.length >= 2;
  if (!valid)
    review.issue('record.series', 'A completed tour needs two or three ordered, completed series.');
  series.forEach((score, index) => {
    const finished =
      Math.max(score.wins_a, score.wins_b) === 5 && Math.min(score.wins_a, score.wins_b) <= 4;
    const stillOpen = wins.a !== 2 && wins.b !== 2;
    if (score.ordinal !== index + 1 || !finished || !stillOpen) {
      review.issue(
        'record.series',
        'Series must be ordered 1–3, finish 5–0 through 5–4, and stop when someone wins two series.',
      );
      valid = false;
    }
    wins.a += Number(score.wins_a === 5);
    wins.b += Number(score.wins_b === 5);
  });
  const seriesWinner = wins.a > wins.b ? tour.trainer_a_id : tour.trainer_b_id;
  if (Math.max(wins.a, wins.b) !== 2 || seriesWinner !== tour.winner_id) {
    review.issue('record.series', 'Series results contradict the fixed tour winner.');
    valid = false;
  }
  return valid;
}

function reviewTourDates(review: TourReviewContext): void {
  const { tour, calendar } = review;
  const lastDay = calendar.at(-1);
  if (lastDay && tour.ends_on !== lastDay.date) {
    review.issue(
      'record.tour.ends_on',
      'End date must match continuous play, odd clinches and the single break day between series.',
    );
  }
  if (tour.ends_on && tour.starts_on.slice(0, 7) !== tour.ends_on.slice(0, 7)) {
    review.warnings.push(
      'This explicitly dated tour crosses a month boundary; month-fit is a generation default, not a ban on authored dates.',
    );
  }
}

function stopVenue(
  review: TourReviewContext,
  stop: TourStopDraft,
): { venue?: StopVenue; proposal?: TourVenueProposal; cityName?: string } {
  const { state } = review;
  const proposal = review.draft.new_venues?.find((entry) => entry.key === stop.venue_key);
  const city = state.venueCities.find((entry) => entry.id === proposal?.city_id);
  if (stop.stadium_id !== null) {
    return {
      venue: state.venues.find((venue) => venue.id === stop.stadium_id),
      proposal,
      cityName: city?.name,
    };
  }
  if (!proposal || !city) return { proposal, cityName: city?.name };
  const venue = {
    name: proposal.name,
    capacity: proposal.capacity,
    city_name: city.name,
    region_id: city.region_id,
  };
  return { venue, proposal, cityName: city.name };
}

/** Alola tours begin and end at its two altars; the Moone is reserved for literal Day 17. */
function alolaIssues(
  stop: TourStopDraft,
  venueName: string,
  day: TourCalendarDay | undefined,
): string[] {
  const issues: string[] = [];
  const dayNumber = day?.day;
  if (stop.stadium_id === null && (dayNumber === 1 || dayNumber === 17)) {
    issues.push('Alola anchor sites must be the existing altars, not newly named substitutes.');
  }
  if (dayNumber === 1 && venueName !== ALOLA_FIRST_ALTAR)
    issues.push('Alola Day 1 starts at Altar of the Sunne.');
  if (dayNumber === 17 && venueName !== ALOLA_FINAL_ALTAR)
    issues.push('Literal Alola Day 17 uses Altar of the Moone.');
  if (venueName === ALOLA_FINAL_ALTAR && day && dayNumber !== 17) {
    issues.push('Moone is reserved for literal Day 17, not every finale.');
  }
  if (venueName === ALOLA_FINAL_ALTAR && stop.ordinal !== 15) {
    issues.push('Moone belongs to potential playing stop 15, usable only on calendar Day 17.');
  }
  return issues;
}

function stopIssues(
  review: TourReviewContext,
  stop: TourStopDraft,
  seen: { ordinals: Set<number>; dates: Set<string> },
): string[] {
  const { tour, calendar } = review;
  const { venue, proposal, cityName } = stopVenue(review, stop);
  const day = calendar.find((entry) => entry.stop_ordinal === stop.ordinal);
  const dated = stop.scheduled_on;
  const snapshotDiffers =
    proposal !== undefined &&
    (stop.venue_name !== proposal.name ||
      stop.capacity !== proposal.capacity ||
      stop.city_name !== cityName);
  const failures: [boolean, string][] = [
    [
      stop.stadium_id !== null && stop.venue_key !== undefined,
      'An existing venue cannot also reference a proposed venue key.',
    ],
    [seen.ordinals.has(stop.ordinal), 'Duplicate stop ordinal.'],
    [venue?.region_id !== tour.host_region_id, 'Venue must exist in the hosting region.'],
    [
      !stop.venue_name.trim() || !stop.city_name.trim(),
      'Historical venue/city names cannot be blank.',
    ],
    [
      calendar.length > 0 && dated !== (day?.date ?? null),
      'Stop dates must match their playing-day ordinal; unused tail stops remain undated.',
    ],
    [
      dated !== null && (!isTitleDate(dated) || seen.dates.has(dated)),
      'Invalid or duplicate playing-day date.',
    ],
    [
      stop.stadium_id === null && snapshotDiffers,
      'New venue snapshots must exactly match their approved name, city and capacity.',
    ],
  ];
  seen.ordinals.add(stop.ordinal);
  if (dated !== null) seen.dates.add(dated);
  const alola =
    review.state.title.regions
      .find((region) => region.id === tour.host_region_id)
      ?.name.toLowerCase() === 'alola';
  return [
    ...failures.filter(([failed]) => failed).map(([, message]) => message),
    ...(alola && venue ? alolaIssues(stop, venue.name, day) : []),
  ];
}

function stopWarnings(
  review: TourReviewContext,
  stop: TourStopDraft,
  usedVenueIds: Set<number>,
): string[] {
  const { venue } = stopVenue(review, stop);
  const warnings: string[] = [];
  if (
    venue &&
    (venue.name !== stop.venue_name ||
      venue.city_name !== stop.city_name ||
      venue.capacity !== stop.capacity)
  ) {
    warnings.push(
      `Stop ${stop.ordinal} uses explicitly reviewed historical metadata, not today’s venue metadata.`,
    );
  }
  if (stop.stadium_id !== null) {
    if (usedVenueIds.has(stop.stadium_id)) {
      warnings.push(
        `Venue #${stop.stadium_id} is repeated by the supplied fixtures; no duplicate was selected automatically.`,
      );
    }
    usedVenueIds.add(stop.stadium_id);
  }
  const clash = review.state.bookings.some(
    (booking) =>
      booking.tour_id !== review.tour.id &&
      booking.stadium_id === stop.stadium_id &&
      booking.scheduled_on === stop.scheduled_on,
  );
  if (stop.scheduled_on && clash) {
    warnings.push(
      `Stop ${stop.ordinal} shares a date/venue with another saved tour; review the clash.`,
    );
  }
  return warnings;
}

function reviewStops(review: TourReviewContext): void {
  const { stops } = review.draft.record;
  const seen = { ordinals: new Set<number>(), dates: new Set<string>() };
  stops.forEach((stop, index) => {
    for (const message of stopIssues(review, stop, seen))
      review.issue(`record.stops.${index}`, message);
  });
  const usedVenueIds = new Set<number>();
  for (const stop of stops) review.warnings.push(...stopWarnings(review, stop, usedVenueIds));
}

function scoresAgreeWithWinner(review: TourReviewContext, battle: TourBattleDraft): boolean {
  const { score_a: a, score_b: b } = battle;
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return battle.winner_id === review.tour.trainer_a_id ? a === 6 && b <= 5 : b === 6 && a <= 5;
}

function battleIssues(
  review: TourReviewContext,
  battle: TourBattleDraft,
  seen: { battles: Set<string>; slots: Set<string> },
): string[] {
  const { tour, calendar } = review;
  const { series, stops } = review.draft.record;
  const key = `${battle.series_ordinal}:${battle.ordinal}`;
  const slotKey = `${battle.stop_ordinal}:${battle.daily_slot}`;
  const duplicate = seen.battles.has(key) || seen.slots.has(slotKey);
  seen.battles.add(key);
  seen.slots.add(slotKey);
  const score = series.find((entry) => entry.ordinal === battle.series_ordinal);
  const day = calendar.find(
    (entry) =>
      entry.series_ordinal === battle.series_ordinal &&
      entry.games.some((game) => game.ordinal === battle.ordinal),
  );
  const slot = day?.games.find((game) => game.ordinal === battle.ordinal)?.daily_slot;
  const clinches = score !== undefined && battle.ordinal === score.wins_a + score.wins_b;
  const seriesWinner = score?.wins_a === 5 ? tour.trainer_a_id : tour.trainer_b_id;
  const failures: [boolean, string][] = [
    [duplicate, 'Duplicate series battle or daily slot.'],
    [!score || battle.ordinal > score.wins_a + score.wins_b, 'Battle falls outside its series.'],
    [
      day?.stop_ordinal !== battle.stop_ordinal || slot !== battle.daily_slot,
      'Battle date/slot violates the two-per-day cadence or series break.',
    ],
    [
      !stops.some(
        (stop) =>
          day !== undefined &&
          stop.ordinal === battle.stop_ordinal &&
          stop.scheduled_on === day.date,
      ),
      'Known battles require the matching dated venue stop.',
    ],
    [!isParticipant(review, battle.winner_id), 'Battle winner is not a tour participant.'],
    [
      !scoresAgreeWithWinner(review, battle),
      'Optional 6v6 scores must be paired and agree with the winner (6 versus 0–5).',
    ],
    [
      clinches && battle.winner_id !== seriesWinner,
      'The clinching battle must be won by the series winner.',
    ],
  ];
  return failures.filter(([failed]) => failed).map(([, message]) => message);
}

function reviewBattles(review: TourReviewContext): void {
  const { tour } = review;
  const { series, battles } = review.draft.record;
  const seen = { battles: new Set<string>(), slots: new Set<string>() };
  battles.forEach((battle, index) => {
    for (const message of battleIssues(review, battle, seen))
      review.issue(`record.battles.${index}`, message);
  });
  for (const score of series) {
    const known = battles.filter((battle) => battle.series_ordinal === score.ordinal);
    const length = score.wins_a + score.wins_b;
    for (const [id, expected] of [
      [tour.trainer_a_id, score.wins_a],
      [tour.trainer_b_id, score.wins_b],
    ] as const) {
      const won = known.filter((battle) => battle.winner_id === id);
      const clinchedEarly =
        expected === 5 && won.filter((battle) => battle.ordinal < length).length > 4;
      if (won.length > expected || clinchedEarly) {
        review.issue(
          'record.battles',
          'Known battle results contradict the series total or clinch early.',
        );
      }
    }
  }
}

function overlapWarnings(review: TourReviewContext): string[] {
  const { tour } = review;
  const end = tour.ends_on ?? tour.starts_on;
  return review.state.tours
    .filter(
      (other) =>
        other.id !== tour.id &&
        other.status !== 'canceled' &&
        other.starts_on <= end &&
        (other.ends_on ?? other.starts_on) >= tour.starts_on &&
        (isParticipant(review, other.trainer_a_id) || isParticipant(review, other.trainer_b_id)),
    )
    .map(
      (other) =>
        `Tour #${other.id} overlaps dates for a participant; no universal travel rule was invented.`,
    );
}

function coverage(draft: TourDraft): TourReviewBody['coverage'] {
  const { series, battles } = draft.record;
  const total = series.reduce((count, score) => count + score.wins_a + score.wins_b, 0);
  if (battles.length === 0) return { known: 0, total, mode: 'summary' };
  return { known: battles.length, total, mode: battles.length === total ? 'complete' : 'partial' };
}

export function buildTourReview(state: TourState, draft: TourDraft): TourReviewBody {
  if (draft.saveKey !== state.title.saveKey || draft.snapshot !== state.snapshot) {
    throw new RequestError(
      409,
      'Tour context belongs to a different or changed save. Refresh, inspect and review again.',
    );
  }
  const tour = draft.record.tour;
  const issues: TourIssue[] = [];
  const review: TourReviewContext = {
    state,
    draft,
    tour,
    participants: [tour.trainer_a_id, tour.trainer_b_id],
    calendar: [],
    issues,
    warnings: [],
    issue: (field, message) => issues.push({ field, message }),
  };
  reviewVenueProposals(review);
  reviewParticipants(review);
  reviewTourFields(review);
  if (reviewSeries(review) && isTitleDate(tour.starts_on)) {
    review.calendar = tourCalendar(tour.starts_on, draft.record.series);
  }
  reviewTourDates(review);
  reviewStops(review);
  reviewBattles(review);
  const titleReview = reviewTourReigns(review);
  reviewReignLinks(review);
  review.warnings.push(...overlapWarnings(review));
  if (!state.title.schemaReady) {
    review.warnings.push(
      'Schema upgrade required before saving; proposals/review/export do not migrate the save.',
    );
  }
  review.warnings.push(
    'No history or current-title change is inferred from the result. Only attached, explicitly reviewed reign edits/links are applied.',
  );
  return {
    draft,
    issues,
    warnings: [...new Set(review.warnings)],
    calendar: review.calendar,
    before: state.previous,
    before_links: state.previousLinks,
    titleReview,
    coverage: coverage(draft),
    canApply: state.title.schemaReady && issues.length === 0,
  };
}
