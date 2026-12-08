import type {
  Region,
  ReviewReceipt,
  TitleReviewBody,
  TitleScopeKey,
} from '../title-history/title-history.types';
import type {
  TourDraft,
  TourMetadata,
  TourRecord,
  TourReignLink,
  TourStopDraft,
  TourVenueProposal,
} from './tour.validation';

export interface TourRow extends Omit<TourMetadata, 'id' | 'contested_scope'> {
  id: number;
  contested_scope_id: number | null;
}

export interface TourSeriesRow {
  id: number;
  tour_id: number;
  ordinal: number;
  wins_a: number;
  wins_b: number;
}

export interface TourStopRow {
  id: number;
  tour_id: number;
  ordinal: number;
  stadium_id: number;
  scheduled_on: string | null;
  venue_name: string;
  city_name: string;
  capacity: number | null;
}

export interface TourBattleRow {
  id: number;
  tour_id: number;
  series_id: number;
  stop_id: number;
  ordinal: number;
  daily_slot: 1 | 2;
  winner_id: number;
  score_a: number | null;
  score_b: number | null;
}

export interface TourVenue {
  id: number;
  name: string;
  capacity: number | null;
  city_name: string;
  region_id: number;
  city_id: number;
  x_coordinate: number | null;
  y_coordinate: number | null;
  population: number | null;
}

/** A city large enough for a new tour stadium that has none yet. */
export interface TourVenueCity {
  id: number;
  name: string;
  region_id: number;
  population: number;
  x_coordinate: number | null;
  y_coordinate: number | null;
}

export interface TourPathProposal {
  stops: TourStopDraft[];
  new_venues: TourVenueProposal[];
  warnings: string[];
  distance: number;
}

export interface TourCalendarDay {
  date: string;
  day: number;
  stop_ordinal: number | null;
  series_ordinal: number | null;
  games: { ordinal: number; daily_slot: 1 | 2 }[];
}

export interface TourIssue {
  field: string;
  message: string;
}

export interface TourReviewBody {
  draft: TourDraft;
  canApply: boolean;
  issues: TourIssue[];
  warnings: string[];
  calendar: TourCalendarDay[];
  coverage: { known: number; total: number; mode: 'summary' | 'partial' | 'complete' };
  before: TourRecord | null;
  before_links: TourReignLink[];
  titleReview: TitleReviewBody | null;
}

export type TourReview = TourReviewBody & ReviewReceipt;

export interface TourContext {
  saveKey: string;
  snapshot: string;
  titleSnapshot: string;
  gameDate: string;
  schemaReady: boolean;
  targetId: number | null;
  regions: Region[];
  scopes: (TitleScopeKey & { label: string })[];
  venues: TourVenue[];
  trainerNames: Record<string, string>;
  draft: TourDraft | null;
  venueCities: TourVenueCity[];
  reignDraftsReady: boolean;
}
