import type { ReignDraft, TitleDraft } from './title-history.validation';

export type TitleKind = 'elite_four' | 'champion' | 'grand_champion';

export interface TitleScopeKey {
  kind: TitleKind;
  region_id: number | null;
}

export interface TitleScopeRow extends TitleScopeKey {
  id: number;
  history_adopted: 0 | 1;
}

export interface TitleReignRow {
  id: number;
  scope_id: number;
  trainer_id: number;
  starts_on: string;
  ends_on: string | null;
  acquisition_tour_id: number | null;
  ending_tour_id: number | null;
  source_ref: string | null;
  notes: string | null;
}

export interface TitleTrainer {
  id: number;
  name: string;
  birthdate: string | null;
  /** Competing at the save's current date. */
  active: boolean;
}

export interface CurrentTitleRow extends TitleScopeKey {
  id: number;
  trainer_id: number;
}

export interface Region {
  id: number;
  name: string;
}

export interface TitleState {
  saveKey: string;
  snapshot: string;
  gameDate: string;
  schemaReady: boolean;
  regions: Region[];
  trainers: TitleTrainer[];
  scopes: TitleScopeRow[];
  reigns: TitleReignRow[];
  current: CurrentTitleRow[];
}

export interface TitleIssue {
  scope: string;
  key: string | null;
  field: string;
  message: string;
}

export interface TitleProjection extends TitleScopeKey {
  before: number[];
  after: number[];
  changed: boolean;
}

export interface TitleOverview {
  saveKey: string;
  snapshot: string;
  gameDate: string;
  schemaReady: boolean;
  regions: Region[];
  scopes: (TitleScopeKey & {
    region_name: string;
    adopted: boolean;
    reignCount: number;
    current: { id: number; name: string }[];
  })[];
  pagination: { page: number; pageSize: number; total: number };
}

export interface ReviewReceipt {
  nonce: string;
  token: string | null;
}

export interface TitleReviewBody {
  draft: TitleDraft;
  issues: TitleIssue[];
  projections: TitleProjection[];
  changes: { scope: string; added: number; edited: number; removed: number; adopting: boolean }[];
  edits: { scope: string; key: string; before: TitleReignRow | null; after: ReignDraft | null }[];
  notices: string[];
  canApply: boolean;
}

export type TitleReview = TitleReviewBody & ReviewReceipt;
