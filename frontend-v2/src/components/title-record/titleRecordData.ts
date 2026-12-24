import axios from 'axios';
import { API_BASE } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import { titleLabels, type TitleKind } from '../title-history/titleHistoryData';

export interface TitleReign {
  key: string;
  kind: TitleKind;
  region_id: number | null;
  region_name: string;
  trainer_id: number | null;
  trainer_name: string;
  /** Exact dates, or null when only the year is known. */
  starts_on: string | null;
  ends_on: string | null;
  starts_year: number | null;
  ends_year: number | null;
  current: boolean;
  /** Null when the reign's dates are not exact. */
  defences: number | null;
}

export interface TrainerTour {
  id: number;
  starts_on: string;
  ends_on: string;
  opponent_id: number;
  opponent_name: string;
  host_region_name: string;
  title: { kind: TitleKind; region_name: string } | null;
  defending: boolean;
  won: boolean;
  /** Battles won and lost in each series, the trainer's first. */
  series: [number, number][];
  nickname: string | null;
}

export interface TrainerTitleRecord {
  gameDate: string;
  wins: number;
  losses: number;
  reigns: TitleReign[];
  tours: TrainerTour[];
}

export interface RegionTitleRecord {
  gameDate: string;
  reigns: TitleReign[];
}

export async function fetchTrainerTitleRecord(trainerId: string): Promise<TrainerTitleRecord> {
  return (
    await axios.get<{ data: TrainerTitleRecord }>(`${API_BASE}/title-history/trainers/${trainerId}`)
  ).data.data;
}

export async function fetchRegionTitleRecord(regionId: number): Promise<RegionTitleRecord> {
  return (
    await axios.get<{ data: RegionTitleRecord }>(`${API_BASE}/title-history/regions/${String(regionId)}`)
  ).data.data;
}

/** "Kanto Champion", or just "Grand Champion" for the world title. */
export const titleName = ({ kind, region_name }: { kind: TitleKind; region_name: string }): string =>
  kind === 'grand_champion' ? titleLabels[kind] : `${region_name} ${titleLabels[kind]}`;

const boundary = (date: string | null, year: number | null): string =>
  date ? formatHistoryDate(date) : String(year ?? 'Unknown');

export const reignStart = (reign: TitleReign): string => boundary(reign.starts_on, reign.starts_year);
export const reignEnd = (reign: TitleReign): string =>
  reign.current ? 'Now' : boundary(reign.ends_on, reign.ends_year);

const MONTHS_PER_YEAR = 12;
const MS_PER_DAY = 86_400_000;

const count = (value: number, unit: string): string => `${String(value)} ${unit}${value === 1 ? '' : 's'}`;

/** How long a reign lasted, or null when its dates are not exact. */
export function reignLength(reign: TitleReign, gameDate: string): string | null {
  const end = reign.current ? gameDate : reign.ends_on;
  if (!reign.starts_on || !end) return null;
  const [from, to] = [new Date(`${reign.starts_on}T00:00:00Z`), new Date(`${end}T00:00:00Z`)];
  const wholeMonths =
    (to.getUTCFullYear() - from.getUTCFullYear()) * MONTHS_PER_YEAR +
    (to.getUTCMonth() - from.getUTCMonth()) -
    (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
  if (wholeMonths < 1) return count(Math.round((to.getTime() - from.getTime()) / MS_PER_DAY), 'day');
  const [years, months] = [Math.floor(wholeMonths / MONTHS_PER_YEAR), wholeMonths % MONTHS_PER_YEAR];
  return [years ? count(years, 'year') : '', months ? count(months, 'month') : ''].filter(Boolean).join(', ');
}
