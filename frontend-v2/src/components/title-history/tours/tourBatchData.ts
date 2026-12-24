import axios from 'axios';
import type { ScopeKey } from '../titleHistoryData';
import type { TourMetadata } from './tourData';
import { API_BASE } from '../../../utils/api';

const API = `${API_BASE}/tours`;

export interface BatchPerson {
  id: number;
  name: string;
}
export interface BatchSeat {
  scope: ScopeKey;
  label: string;
  holders: BatchPerson[];
  /** Suggested challengers, best first. */
  challengers: BatchChoice[];
}
export interface BatchSavedTour {
  id: number;
  starts_on: string;
  label: string;
  holder: string;
  challenger: string;
  winner: string;
}
export interface BatchChoice extends BatchPerson {
  reason: string;
}
/** One drafted tour: a title change from the reign history, or a defence. */
export interface DraftTour {
  kind: 'change' | 'defence';
  scope: ScopeKey;
  label: string;
  /** Null when the history shows nobody losing the seat. */
  holder: BatchPerson | null;
  holderOptions: BatchPerson[];
  challenger: BatchChoice;
  alternatives: BatchChoice[];
  month: number;
  host_region_id: number;
  include: boolean;
  /** What to look at, if anything. */
  check: string | null;
}
/** One region's (or the Grand title's) drafted tours in one year. */
export interface DraftGroup {
  year: number;
  region_id: number | null;
  /** Months that can hold a tour that year. */
  months: number[];
  tours: DraftTour[];
  saved: number;
  /** Top challengers who wait until the next year. */
  passed: string[];
}
export interface TourBatchOutline {
  year: number;
  seats: BatchSeat[];
  /** Every trainer who could plausibly challenge that year, best first. */
  valid: BatchChoice[];
  saved: BatchSavedTour[];
}
export interface BatchEntry {
  year: number;
  scope: ScopeKey;
  holder_id: number;
  challenger_id: number;
  winner_id: number;
  month: number;
  host_region_id: number;
  relative_strength: TourMetadata['relative_strength'];
  favored_trainer_id: number | null;
}
export interface BatchProposalTour {
  index: number;
  starts_on: string;
  ends_on: string | null;
  host: string;
  stops: string[];
  series: string;
  winner: string;
  digest: string;
  notes: string[];
}
export interface BatchFailure {
  index: number;
  reason: string;
}
export interface TourBatchProposal {
  tours: BatchProposalTour[];
  failed: BatchFailure[];
}
export interface TourBatchResult {
  saved: number;
  failed: BatchFailure[];
  /** New backup, or null when today's was already made. */
  backup: string | null;
}

export async function fetchBatchOutline(
  year: number,
  regionId: number | null,
): Promise<TourBatchOutline> {
  return (
    await axios.post<{ data: TourBatchOutline }>(`${API}/batch-outline`, {
      year,
      region_id: regionId,
    })
  ).data.data;
}

/** `regionId` null drafts the Grand title only; undefined drafts everything. */
export async function fetchYearsDraft(
  from: number,
  to: number,
  regionId: number | null | undefined,
  recentWinners: boolean,
): Promise<DraftGroup[]> {
  return (
    await axios.post<{ data: DraftGroup[] }>(`${API}/years-draft`, {
      from,
      to,
      region_id: regionId,
      recent_winners: recentWinners,
    })
  ).data.data;
}

export async function proposeBatch(
  entries: readonly BatchEntry[],
): Promise<TourBatchProposal> {
  return (
    await axios.post<{ data: TourBatchProposal }>(`${API}/batch-proposals`, { entries })
  ).data.data;
}

export async function applyBatch(
  entries: readonly BatchEntry[],
  digests: readonly string[],
): Promise<TourBatchResult> {
  return (
    await axios.post<{ data: TourBatchResult }>(`${API}/batch-apply`, {
      entries,
      digests,
      confirm: true,
    })
  ).data.data;
}
