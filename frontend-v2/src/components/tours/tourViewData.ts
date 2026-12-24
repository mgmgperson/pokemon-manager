import axios from 'axios';
import { API_BASE } from '../../utils/api';
import { titleLabels, type TitleKind } from '../title-history/titleHistoryData';

export interface TourTrainer {
  id: number;
  name: string;
}

export interface TourBattle {
  ordinal: number;
  winner_id: number;
  score_a: number | null;
  score_b: number | null;
}

export interface TourStop {
  ordinal: number;
  scheduled_on: string;
  venue_name: string;
  city_id: number;
  city_name: string;
  capacity: number | null;
  x_coordinate: number | null;
  y_coordinate: number | null;
  series_ordinal: number | null;
  battles: TourBattle[];
}

export interface TourSeries {
  ordinal: number;
  wins_a: number;
  wins_b: number;
}

export interface TourView {
  id: number;
  nickname: string | null;
  title: { kind: TitleKind; region_id: number | null; region_name: string | null } | null;
  host_region_id: number;
  host_region_name: string;
  starts_on: string;
  ends_on: string | null;
  /** The holder of a contested title comes first. */
  trainers: [TourTrainer, TourTrainer];
  winner_id: number | null;
  series: TourSeries[];
  stops: TourStop[];
}

export interface TourListEntry {
  id: number;
  nickname: string | null;
  starts_on: string;
  ends_on: string | null;
  trainer_a_id: number;
  trainer_a_name: string;
  trainer_b_id: number;
  trainer_b_name: string;
  winner_id: number | null;
  title_kind: TitleKind | null;
  title_region_name: string | null;
  series_a: number;
  series_b: number;
}

export interface TourFilters {
  regionId: number | null;
  kind: TitleKind | null;
  named: boolean;
}

export async function fetchTourView(tourId: string): Promise<TourView> {
  return (await axios.get<{ data: TourView }>(`${API_BASE}/tours/${tourId}`)).data.data;
}

export async function fetchTourList(
  { regionId, kind, named }: TourFilters,
  page: number,
  pageSize: number,
): Promise<{ tours: TourListEntry[]; total: number }> {
  return (
    await axios.get<{ data: { tours: TourListEntry[]; total: number } }>(`${API_BASE}/tours`, {
      params: {
        page: page + 1,
        pageSize,
        regionId: regionId ?? undefined,
        kind: kind ?? undefined,
        named: named || undefined,
      },
    })
  ).data.data;
}

export async function fetchRegionNames(): Promise<{ id: number; name: string }[]> {
  return (await axios.get<{ data: { id: number; name: string }[] }>(`${API_BASE}/regions`)).data.data;
}

/** "Kanto Champion", "Grand Champion", or "Friendly" when no title was at stake. */
export function stakes(kind: TitleKind | null, regionName: string | null): string {
  if (!kind) return 'Friendly';
  return regionName ? `${regionName} ${titleLabels[kind]}` : titleLabels[kind];
}

/** Series won by the first and second trainer. */
export const seriesScore = (series: readonly TourSeries[]): [number, number] => [
  series.filter((entry) => entry.wins_a > entry.wins_b).length,
  series.filter((entry) => entry.wins_b > entry.wins_a).length,
];
