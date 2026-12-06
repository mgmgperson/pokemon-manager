import axios from 'axios';
import type { ScopeKey, TitleDraft, TitleReview } from '../titleHistoryData';

export type Evidence = 'authored' | 'generated' | 'persisted';
export interface TourMetadata {
  id: number | null;
  trainer_a_id: number;
  trainer_b_id: number;
  host_region_id: number;
  purpose: 'title' | 'friendly' | 'cup';
  contested_scope: ScopeKey | null;
  status: 'scheduled' | 'ongoing' | 'completed' | 'canceled';
  starts_on: string;
  ends_on: string | null;
  winner_id: number | null;
  series_best_of: 3;
  battle_best_of: 9;
  relative_strength: 'even' | 'slight' | 'clear' | 'overwhelming';
  favored_trainer_id: number | null;
  parent_stage_event_id: number | null;
  participant_a_id: number | null;
  participant_b_id: number | null;
  round: number | null;
  group_label: string | null;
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
  series: Array<SeriesScore & { source: Evidence }>;
  stops: Array<{
    ordinal: number;
    stadium_id: number | null;
    venue_key?: string;
    scheduled_on: string | null;
    venue_name: string;
    city_name: string;
    capacity: number | null;
  }>;
  battles: Array<{
    series_ordinal: number;
    ordinal: number;
    stop_ordinal: number;
    daily_slot: 1 | 2;
    winner_id: number;
    score_a: number | null;
    score_b: number | null;
    source: Evidence;
  }>;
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
  regions: Array<{ id: number; name: string }>;
  scopes: Array<ScopeKey & { label: string }>;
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
  locked_series: Array<SeriesScore | null>;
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
  games: Array<{ ordinal: number; daily_slot: 1 | 2 }>;
}
export interface TourReview {
  draft: TourDraft;
  nonce: string;
  token: string | null;
  canApply: boolean;
  issues: Array<{ field: string; message: string }>;
  warnings: string[];
  calendar: CalendarDay[];
  coverage: { known: number; total: number; mode: 'summary' | 'partial' | 'complete' };
  before: TourRecord | null;
  before_links: ReignLink[];
  titleReview: Omit<TitleReview, 'nonce' | 'token'> | null;
}
export interface TourPage {
  tours: Array<
    Pick<TourMetadata, 'id' | 'starts_on' | 'purpose' | 'status'> & {
      trainer_a_name: string;
      trainer_b_name: string;
    }
  >;
  total: number;
}
const API = 'http://localhost:5000/tours';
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
export async function fetchTourMatchups(
  context: TourContext,
  input: {
    as_of: string;
    region_id: number;
    scope: ScopeKey | null;
    incumbent_id: number | null;
    seed: string;
    page: number;
    pageSize: number;
    reviewed_winners: ReviewedWinner[];
    confirmWinnerContext: boolean;
    historyRevision?: number;
  },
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
export async function generateTourPath(
  context: TourContext,
  regionId: number,
  seed: string,
  stops: TourRecord['stops'],
  newVenues: VenueProposal[],
  locked: number[],
): Promise<PathProposal> {
  return (
    await axios.post<{ data: PathProposal }>(`${API}/route-proposals`, {
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      tourId: context.targetId,
      region_id: regionId,
      seed,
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
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tour-proposal.json';
  link.click();
  URL.revokeObjectURL(url);
}
export function initialTourBrief(context: TourContext): TourBrief {
  const month = new Date(`${context.gameDate}T00:00:00Z`);
  month.setUTCDate(1);
  month.setUTCMonth(month.getUTCMonth() - 1);
  const tour = context.draft?.record.tour;
  return {
    trainer_a_id: tour?.trainer_a_id ?? 0,
    trainer_b_id: tour?.trainer_b_id ?? 0,
    host_region_id: tour?.host_region_id ?? context.regions[0]?.id ?? 0,
    purpose: tour?.purpose ?? 'title',
    contested_scope: tour
      ? tour.contested_scope
      : { kind: 'champion', region_id: context.regions[0]?.id ?? null },
    winner_id: tour?.winner_id ?? null,
    relative_strength: tour?.relative_strength ?? 'even',
    favored_trainer_id: tour?.favored_trainer_id ?? null,
    year: month.getUTCFullYear(),
    month: month.getUTCMonth() + 1,
    starts_on: null,
    venue_ids:
      context.draft?.record.stops.flatMap((stop) =>
        stop.stadium_id === null ? [] : [stop.stadium_id],
      ) ?? [],
    locked_series:
      context.draft?.record.series.map((score) =>
        score.source === 'generated'
          ? null
          : { ordinal: score.ordinal, wins_a: score.wins_a, wins_b: score.wins_b },
      ) ?? [],
    generate_scores: false,
    seed: `tour-${context.gameDate}`,
    parent_stage_event_id: tour?.parent_stage_event_id ?? null,
    participant_a_id: tour?.participant_a_id ?? null,
    participant_b_id: tour?.participant_b_id ?? null,
    round: tour?.round ?? null,
    group_label: tour?.group_label ?? null,
    nickname: tour?.nickname ?? null,
    source_ref: tour?.source_ref ?? null,
    notes: tour?.notes ?? null,
  };
}
