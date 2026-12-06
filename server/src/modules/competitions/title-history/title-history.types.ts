export type TitleKind = 'elite_four' | 'champion' | 'grand_champion';

export interface TitleScopeRow {
  id: number;
  kind: TitleKind;
  region_id: number | null;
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

export interface TitleScopeKey {
  kind: TitleKind;
  region_id: number | null;
}

export interface ReignDraft {
  key: string;
  id: number | null;
  trainer_id: number | null;
  trainer_name: string;
  starts_on: string;
  ends_on: string | null;
  source_ref: string | null;
  notes: string | null;
  starts_year?: number;
  ends_year?: number;
}

export interface ScopeDraft extends TitleScopeKey {
  region_name: string;
  adopt: boolean;
  reigns: ReignDraft[];
}

export interface TitleDraft {
  version: 1;
  saveKey: string;
  snapshot: string;
  scopes: ScopeDraft[];
}

export interface TitleTrainer {
  id: number;
  name: string;
  birthdate: string | null;
}
export interface CurrentTitleRow extends TitleScopeKey {
  id: number;
  trainer_id: number;
}
export interface TitleState {
  saveKey: string;
  snapshot: string;
  gameDate: string;
  schemaReady: boolean;
  regions: Array<{ id: number; name: string }>;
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
  regions: TitleState['regions'];
  scopes: Array<
    TitleScopeKey & {
      region_name: string;
      adopted: boolean;
      reignCount: number;
      current: Array<{ id: number; name: string }>;
    }
  >;
  pagination: { page: number; pageSize: number; total: number };
}

export interface TitleReview {
  draft: TitleDraft;
  nonce: string;
  token: string | null;
  issues: TitleIssue[];
  projections: TitleProjection[];
  changes: Array<{
    scope: string;
    added: number;
    edited: number;
    removed: number;
    adopting: boolean;
  }>;
  edits: Array<{
    scope: string;
    key: string;
    before: TitleReignRow | null;
    after: ReignDraft | null;
  }>;
  notices: string[];
  canApply: boolean;
}
