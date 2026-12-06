export interface TourRow {
  id: number;
  trainer_a_id: number;
  trainer_b_id: number;
  host_region_id: number;
  purpose: 'title' | 'friendly' | 'cup';
  contested_scope_id: number | null;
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

export interface TourScore {
  ordinal: number;
  wins_a: number;
  wins_b: number;
}
export type TourEvidence = 'generated' | 'authored' | 'persisted';
export interface TourSeriesDraft extends TourScore {
  source: TourEvidence;
}
export type TourStopDraft = Omit<TourStopRow, 'id' | 'tour_id' | 'stadium_id'> & {
  stadium_id: number | null;
  venue_key?: string;
};
export interface TourVenueProposal {
  key: string;
  city_id: number;
  name: string;
  capacity: number;
}
export interface TourBattleDraft extends Omit<
  TourBattleRow,
  'id' | 'tour_id' | 'series_id' | 'stop_id'
> {
  series_ordinal: number;
  stop_ordinal: number;
  source: TourEvidence;
}
export interface TourRecord {
  tour: Omit<TourRow, 'id' | 'contested_scope_id'> & {
    id: number | null;
    contested_scope: import('../title-history/title-history.types').TitleScopeKey | null;
  };
  series: TourSeriesDraft[];
  stops: TourStopDraft[];
  battles: TourBattleDraft[];
  dates_source: TourEvidence;
}
export interface TourReignLink {
  scope: import('../title-history/title-history.types').TitleScopeKey;
  key: string;
  role: 'acquisition' | 'ending';
}
export interface TourDraft {
  version: 1;
  saveKey: string;
  snapshot: string;
  record: TourRecord;
  reigns: import('../title-history/title-history.types').TitleDraft | null;
  reign_links: TourReignLink[];
  reign_mode?: 'finalize' | 'unfinished';
  new_venues?: TourVenueProposal[];
}
export interface TourVenue {
  id: number;
  name: string;
  capacity: number | null;
  city_name: string;
  region_id: number;
  city_id?: number;
  x_coordinate?: number | null;
  y_coordinate?: number | null;
  population?: number | null;
}
export interface TourVenueCity {
  id: number;
  name: string;
  region_id: number;
  population: number;
  x_coordinate: number | null;
  y_coordinate: number | null;
}
export interface TourPathLock {
  ordinal: number;
  stadium_id: number | null;
  venue_key?: string;
}
export interface TourPathProposal {
  stops: TourStopDraft[];
  new_venues: TourVenueProposal[];
  warnings: string[];
  distance: number;
}
export interface TourBrief {
  trainer_a_id: number;
  trainer_b_id: number;
  host_region_id: number;
  purpose: 'title' | 'friendly' | 'cup';
  contested_scope: TourRecord['tour']['contested_scope'];
  winner_id: number | null;
  relative_strength: TourRow['relative_strength'];
  favored_trainer_id: number | null;
  year: number;
  month: number;
  starts_on: string | null;
  venue_ids: number[];
  locked_series: Array<TourScore | null>;
  generate_scores: boolean;
  seed: string;
  parent_stage_event_id: number | null;
  participant_a_id: number | null;
  participant_b_id: number | null;
  round: number | null;
  group_label: string | null;
  nickname: string | null;
  source_ref: string | null;
  notes: string | null;
  route?: TourStopDraft[];
  new_venues?: TourVenueProposal[];
}
export interface TourCalendarDay {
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
  calendar: TourCalendarDay[];
  coverage: { known: number; total: number; mode: 'summary' | 'partial' | 'complete' };
  before: TourRecord | null;
  before_links: TourReignLink[];
  titleReview: Omit<
    import('../title-history/title-history.types').TitleReview,
    'nonce' | 'token'
  > | null;
}

export interface TourContext {
  saveKey: string;
  snapshot: string;
  titleSnapshot: string;
  gameDate: string;
  schemaReady: boolean;
  targetId: number | null;
  regions: Array<{ id: number; name: string }>;
  scopes: Array<import('../title-history/title-history.types').TitleScopeKey & { label: string }>;
  venues: TourVenue[];
  trainerNames: Record<string, string>;
  draft: TourDraft | null;
  venueCities: TourVenueCity[];
  reignDraftsReady?: boolean;
}
