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
/** A reign starting this year: its challenger won a tour against one of `outgoing`. */
export interface BatchGuaranteed {
  scope: ScopeKey;
  label: string;
  challenger: BatchPerson;
  outgoing: BatchPerson[];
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
/** A suggested earned challenge from "Fill the year". */
export interface BatchFillTour {
  scope: ScopeKey;
  label: string;
  holder: BatchPerson;
  holderOptions: BatchPerson[];
  challenger: BatchChoice;
  alternatives: BatchChoice[];
  month: number;
}
export interface TourBatchOutline {
  year: number;
  seats: BatchSeat[];
  /** Every trainer who could plausibly challenge that year, best first. */
  valid: BatchChoice[];
  guaranteed: BatchGuaranteed[];
  saved: BatchSavedTour[];
}
export interface BatchEntry {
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

export async function fetchBatchFill(
  year: number,
  regionId: number | null,
  recentWinners: boolean,
): Promise<BatchFillTour[]> {
  return (
    await axios.post<{ data: BatchFillTour[] }>(`${API}/batch-fill`, {
      year,
      region_id: regionId,
      recent_winners: recentWinners,
    })
  ).data.data;
}

export async function proposeBatch(
  year: number,
  entries: readonly BatchEntry[],
): Promise<TourBatchProposal> {
  return (
    await axios.post<{ data: TourBatchProposal }>(`${API}/batch-proposals`, { year, entries })
  ).data.data;
}

export async function applyBatch(
  year: number,
  entries: readonly BatchEntry[],
  digests: readonly string[],
): Promise<TourBatchResult> {
  return (
    await axios.post<{ data: TourBatchResult }>(`${API}/batch-apply`, {
      year,
      entries,
      digests,
      confirm: true,
    })
  ).data.data;
}
