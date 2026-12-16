import axios from 'axios';
import {
  downloadJson,
  scopeKey,
  type ReignDraft,
  type ScopeKey,
  type TitleDraft,
  type TitleReview,
} from '../titleHistoryData';
import { API_BASE } from '../../../utils/api';

export type Evidence = 'authored' | 'generated' | 'persisted';
/** A tour route has at most this many playing stops (the server's path generator matches). */
export const MAX_TOUR_STOPS = 15;
export interface TourMetadata {
  id: number | null;
  trainer_a_id: number;
  trainer_b_id: number;
  host_region_id: number;
  purpose: 'title' | 'friendly';
  contested_scope: ScopeKey | null;
  status: 'scheduled' | 'ongoing' | 'completed' | 'canceled';
  starts_on: string;
  ends_on: string | null;
  winner_id: number | null;
  series_best_of: 3;
  battle_best_of: 9;
  relative_strength: 'even' | 'slight' | 'clear' | 'overwhelming';
  favored_trainer_id: number | null;
  // Cup tours are no longer authored; the server still expects these keys as null.
  parent_stage_event_id: null;
  participant_a_id: null;
  participant_b_id: null;
  round: null;
  group_label: null;
  nickname: string | null;
  source_ref: string | null;
  notes: string | null;
}
export interface SeriesScore {
  ordinal: number;
  wins_a: number;
  wins_b: number;
}
export interface TourRecord {
  tour: TourMetadata;
  dates_source: Evidence;
  series: (SeriesScore & { source: Evidence })[];
  stops: {
    ordinal: number;
    stadium_id: number | null;
    venue_key?: string;
    scheduled_on: string | null;
    venue_name: string;
    city_name: string;
    capacity: number | null;
  }[];
  battles: {
    series_ordinal: number;
    ordinal: number;
    stop_ordinal: number;
    daily_slot: 1 | 2;
    winner_id: number;
    score_a: number | null;
    score_b: number | null;
    source: Evidence;
  }[];
}
export interface ReignLink {
  scope: ScopeKey;
  key: string;
  role: 'acquisition' | 'ending';
}
export interface TourDraft {
  version: 1;
  saveKey: string;
  snapshot: string;
  record: TourRecord;
  reigns: TitleDraft | null;
  reign_links: ReignLink[];
  reign_mode?: 'finalize' | 'unfinished';
  new_venues?: VenueProposal[];
}
export interface VenueProposal {
  key: string;
  city_id: number;
  name: string;
  capacity: number;
}
export interface VenueCity {
  id: number;
  name: string;
  region_id: number;
  population: number;
  x_coordinate: number | null;
  y_coordinate: number | null;
}
export interface PathProposal {
  stops: TourRecord['stops'];
  new_venues: VenueProposal[];
  warnings: string[];
  distance: number;
}
export interface Venue {
  id: number;
  name: string;
  capacity: number | null;
  city_name: string;
  region_id: number;
  x_coordinate?: number | null;
  y_coordinate?: number | null;
}
export interface ReviewedWinner {
  trainer_id: number;
  region_id: number;
  won_on: string;
  source_ref: string;
}
export interface MatchupCandidate {
  id: number;
  name: string;
  age: number | null;
  reasons: string[];
  uncertain?: boolean;
}
export interface MatchupPage {
  incumbents: MatchupCandidate[];
  candidates: MatchupCandidate[];
  total: number;
  warnings: string[];
}
export interface TourContext {
  saveKey: string;
  snapshot: string;
  titleSnapshot: string;
  gameDate: string;
  schemaReady: boolean;
  targetId: number | null;
  regions: { id: number; name: string }[];
  scopes: (ScopeKey & { label: string })[];
  venues: Venue[];
  trainerNames: Record<string, string>;
  draft: TourDraft | null;
  venueCities: VenueCity[];
  reignDraftsReady?: boolean;
}
export type TourBrief = Omit<
  TourMetadata,
  'id' | 'status' | 'starts_on' | 'ends_on' | 'series_best_of' | 'battle_best_of'
> & {
  year: number;
  month: number;
  starts_on: string | null;
  venue_ids: number[];
  locked_series: (SeriesScore | null)[];
  generate_scores: boolean;
  seed: string;
  route?: TourRecord['stops'];
  new_venues?: VenueProposal[];
};
export interface CalendarDay {
  date: string;
  day: number;
  stop_ordinal: number | null;
  series_ordinal: number | null;
  games: { ordinal: number; daily_slot: 1 | 2 }[];
}
export interface TourReview {
  draft: TourDraft;
  nonce: string;
  token: string | null;
  canApply: boolean;
  issues: { field: string; message: string }[];
  warnings: string[];
  calendar: CalendarDay[];
  coverage: { known: number; total: number; mode: 'summary' | 'partial' | 'complete' };
  before: TourRecord | null;
  before_links: ReignLink[];
  titleReview: Omit<TitleReview, 'nonce' | 'token'> | null;
}
export interface TourPage {
  tours: (Pick<TourMetadata, 'id' | 'starts_on' | 'purpose' | 'status'> & {
    trainer_a_name: string;
    trainer_b_name: string;
  })[];
  total: number;
}
const API = `${API_BASE}/tours`;
export async function fetchTourContext(tourId: number | null): Promise<TourContext> {
  return (
    await axios.get<{ data: TourContext }>(`${API}/context`, {
      params: { tourId: tourId ?? undefined },
    })
  ).data.data;
}
export async function fetchTourPage(
  page: number,
  regionId: number | null,
  purpose: string,
  kind: string,
): Promise<TourPage> {
  return (
    await axios.get<{ data: TourPage }>(API, {
      params: {
        page: page + 1,
        pageSize: 10,
        regionId: regionId ?? undefined,
        purpose: purpose || undefined,
        kind: kind || undefined,
      },
    })
  ).data.data;
}
export async function generateTour(context: TourContext, brief: TourBrief): Promise<TourDraft> {
  return (
    await axios.post<{ data: TourDraft }>(`${API}/proposals`, {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: context.targetId,
      brief,
    })
  ).data.data;
}
/** What a matchup lookup asks about; paging is separate so results can be checked as current. */
export interface MatchupQuery {
  as_of: string;
  region_id: number;
  scope: ScopeKey | null;
  incumbent_id: number | null;
  seed: string;
  reviewed_winners: ReviewedWinner[];
  confirmWinnerContext: boolean;
  historyRevision?: number;
}
export async function fetchTourMatchups(
  context: TourContext,
  input: MatchupQuery & { page: number; pageSize: number },
): Promise<MatchupPage> {
  return (
    await axios.post<{ data: MatchupPage }>(`${API}/matchup-proposals`, {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: context.targetId,
      ...input,
    })
  ).data.data;
}
export async function rerollTourBattles(
  draft: TourDraft,
  seed: string,
  locked: string[],
  scores: boolean,
): Promise<TourDraft> {
  return (
    await axios.post<{ data: TourDraft }>(`${API}/battle-proposals`, {
      draft,
      seed,
      locked,
      scores,
    })
  ).data.data;
}
export async function proposeTourTitleChange(
  draft: TourDraft,
  championRegionId: number | null,
): Promise<TourDraft> {
  return (
    await axios.post<{ data: TourDraft }>(`${API}/title-change-proposals`, {
      draft,
      championRegionId,
    })
  ).data.data;
}
export type CapacityPreference = 'variety' | 'large' | 'strong';

export interface PathRequest {
  regionId: number;
  seed: string;
  capacityPreference?: CapacityPreference;
  stops: TourRecord['stops'];
  newVenues: VenueProposal[];
  /** Ordinals of stops the new path must keep. */
  locked: number[];
}
export async function generateTourPath(
  context: TourContext,
  { regionId, seed, stops, newVenues, locked, capacityPreference = 'large' }: PathRequest,
): Promise<PathProposal> {
  return (
    await axios.post<{ data: PathProposal }>(`${API}/route-proposals`, {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: context.targetId,
      region_id: regionId,
      seed,
      capacity_preference: capacityPreference,
      new_venues: newVenues,
      locks: stops
        .filter((stop) => locked.includes(stop.ordinal))
        .map((stop) => ({
          ordinal: stop.ordinal,
          stadium_id: stop.stadium_id,
          ...(stop.venue_key ? { venue_key: stop.venue_key } : {}),
        })),
    })
  ).data.data;
}
export async function reviewTour(draft: TourDraft): Promise<TourReview> {
  return (await axios.post<{ data: TourReview }>(`${API}/review`, draft)).data.data;
}
export async function importTour(value: unknown): Promise<TourDraft> {
  return (await axios.post<{ data: TourDraft }>(`${API}/import`, value)).data.data;
}
export async function applyTour(
  review: TourReview,
  confirmNewVenues = false,
): Promise<{ tourId: number }> {
  return (
    await axios.post<{ data: { tourId: number } }>(`${API}/apply`, {
      draft: review.draft,
      nonce: review.nonce,
      token: review.token,
      confirm: true,
      confirmNewVenues,
    })
  ).data.data;
}
export function exportTour(draft: TourDraft): void {
  downloadJson('tour-proposal.json', draft);
}
/** Cup fields are no longer authored; the generator still expects them as null. */
const NO_CUP = {
  parent_stage_event_id: null,
  participant_a_id: null,
  participant_b_id: null,
  round: null,
  group_label: null,
} as const;

/** The month before the save date, where a new tour is proposed by default. */
function previousMonth(gameDate: string): { year: number; month: number } {
  const month = new Date(`${gameDate}T00:00:00Z`);
  month.setUTCDate(1);
  month.setUTCMonth(month.getUTCMonth() - 1);
  return { year: month.getUTCFullYear(), month: month.getUTCMonth() + 1 };
}

/** Generation inputs that reproduce a saved tour: its venues and authored series scores. */
function savedTourBrief(draft: TourDraft): Omit<TourBrief, 'year' | 'month' | 'seed'> {
  const tour = draft.record.tour;
  return {
    ...NO_CUP,
    trainer_a_id: tour.trainer_a_id,
    trainer_b_id: tour.trainer_b_id,
    host_region_id: tour.host_region_id,
    purpose: tour.purpose,
    contested_scope: tour.contested_scope,
    winner_id: tour.winner_id,
    relative_strength: tour.relative_strength,
    favored_trainer_id: tour.favored_trainer_id,
    starts_on: null,
    venue_ids: draft.record.stops.flatMap((stop) =>
      stop.stadium_id === null ? [] : [stop.stadium_id],
    ),
    locked_series: draft.record.series.map((score) =>
      score.source === 'generated'
        ? null
        : { ordinal: score.ordinal, wins_a: score.wins_a, wins_b: score.wins_b },
    ),
    generate_scores: false,
    nickname: tour.nickname,
    source_ref: tour.source_ref,
    notes: tour.notes,
  };
}

function newTourBrief(context: TourContext): Omit<TourBrief, 'year' | 'month' | 'seed'> {
  const regionId = context.regions.length ? context.regions[0].id : null;
  return {
    ...NO_CUP,
    trainer_a_id: 0,
    trainer_b_id: 0,
    host_region_id: regionId ?? 0,
    purpose: 'title',
    contested_scope: { kind: 'champion', region_id: regionId },
    winner_id: null,
    relative_strength: 'even',
    favored_trainer_id: null,
    starts_on: null,
    venue_ids: [],
    locked_series: [],
    generate_scores: false,
    nickname: null,
    source_ref: null,
    notes: null,
  };
}

export function initialTourBrief(context: TourContext): TourBrief {
  const base = context.draft ? savedTourBrief(context.draft) : newTourBrief(context);
  return { ...base, ...previousMonth(context.gameDate), seed: `tour-${context.gameDate}` };
}

type TourStop = TourRecord['stops'][number];
export type TourBattle = TourRecord['battles'][number];

/** Identifies a battle by its place in the tour, which survives rerolls and edits. */
export const battleId = (battle: TourBattle): string =>
  `${String(battle.series_ordinal)}:${String(battle.ordinal)}`;

/** The brief's route, or its chosen venues as an undated route. */
export function briefStops(brief: TourBrief, venues: readonly Venue[]): TourStop[] {
  if (brief.route) return brief.route;
  return brief.venue_ids.flatMap((id, index) => {
    const venue = venues.find((entry) => entry.id === id);
    if (!venue) return [];
    return [
      {
        ordinal: index + 1,
        stadium_id: id,
        scheduled_on: null,
        venue_name: venue.name,
        city_name: venue.city_name,
        capacity: venue.capacity,
      },
    ];
  });
}

/** Dates each stop by the calendar's playing day; unused stops stay undated. */
export const datedStops = (
  stops: readonly TourStop[],
  calendar: readonly CalendarDay[],
): TourStop[] =>
  stops.map((stop) => ({
    ...stop,
    scheduled_on: calendar.find((day) => day.stop_ordinal === stop.ordinal)?.date ?? null,
  }));

/** The draft with a new record, dropping proposed venues no stop uses any more. */
export function withRecord(draft: TourDraft, record: TourRecord): TourDraft {
  const new_venues = draft.new_venues?.filter((venue) =>
    record.stops.some((stop) => stop.venue_key === venue.key),
  );
  return { ...draft, record, new_venues };
}

/** Moves dates, stops and daily slots onto a reviewed calendar; results stay as they are. */
export function withReviewedCalendar(
  draft: TourDraft,
  calendar: readonly CalendarDay[],
): TourDraft {
  const lastDay = calendar[calendar.length - 1] as CalendarDay | undefined;
  if (!lastDay) return draft;
  const battles = draft.record.battles.map((battle) => {
    const day = calendar.find(
      (entry) =>
        entry.series_ordinal === battle.series_ordinal &&
        entry.games.some((game) => game.ordinal === battle.ordinal),
    );
    const game = day?.games.find((entry) => entry.ordinal === battle.ordinal);
    // Playing days always have a stop; an unplaced day leaves the battle as it was.
    if (!game || day?.stop_ordinal == null) return battle;
    return { ...battle, stop_ordinal: day.stop_ordinal, daily_slot: game.daily_slot };
  });
  const record: TourRecord = {
    ...draft.record,
    dates_source: 'generated',
    tour: { ...draft.record.tour, ends_on: lastDay.date },
    stops: datedStops(draft.record.stops, calendar),
    battles,
  };
  return { ...draft, record };
}

/** Replaces one attached reign row, identified by scope and key. */
export function withEditedReign(draft: TourDraft, scope: ScopeKey, reign: ReignDraft): TourDraft {
  if (!draft.reigns) return draft;
  const scopes = draft.reigns.scopes.map((entry) =>
    scopeKey(entry) === scopeKey(scope)
      ? { ...entry, reigns: entry.reigns.map((row) => (row.key === reign.key ? reign : row)) }
      : entry,
  );
  return { ...draft, reigns: { ...draft.reigns, scopes } };
}

export const reignLinkKey = (link: ReignLink): string =>
  `${scopeKey(link.scope)}:${link.key}:${link.role}`;
