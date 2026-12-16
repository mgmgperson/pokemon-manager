import axios from 'axios';
import type { BasicRegion } from '../../types/region';
import { API_BASE } from '../../utils/api';

export interface Stadium {
  id: number;
  name: string | null;
  type: string | null;
  capacity: number | null;
}

export interface StadiumCity {
  id: number;
  name: string | null;
  population: number | null;
  stadiums: Stadium[];
}

export interface StadiumCityPage {
  cities: StadiumCity[];
  total: number;
}

export interface StadiumCityQuery {
  regionId: number;
  page: number;
  pageSize: number;
  search?: string;
  availability?: 'all' | 'with' | 'without';
  sort?: 'population' | 'name';
  direction?: 'asc' | 'desc';
  cityId?: number;
}

export interface NewStadium {
  cityId: number;
  region_id: number;
  name: string;
  type: string | null;
  capacity: number | null;
}

export const stadiumCitiesKey = ['stadium-cities'] as const;

export function positiveId(value: string | null): number | undefined {
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function cityLabel(city: StadiumCity): string {
  return city.name ?? `City #${city.id}`;
}

export function stadiumLabel(stadium: Stadium): string {
  const name = stadium.name ?? `Stadium #${stadium.id}`;
  return `${name} (${stadium.capacity?.toLocaleString() ?? 'unknown'})`;
}

export function parseCapacity(value: string): number | null {
  if (!value.trim()) return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('Capacity must be a whole number of seats, zero, or blank.');
  }
  return Number(value);
}

export function stadiumError(error: unknown): string {
  if (axios.isAxiosError<{ error?: unknown } | undefined>(error) && typeof error.response?.data?.error === 'string') {
    return error.response.data.error;
  }
  return error instanceof Error ? error.message : 'Stadium request failed. Please retry.';
}

export async function fetchStadiumCities(input: StadiumCityQuery): Promise<StadiumCityPage> {
  const { regionId, ...params } = input;
  const response = await axios.get<{ data: StadiumCityPage }>(`${API_BASE}/regions/${regionId}/stadiums`, { params });
  return response.data.data;
}

export async function fetchStadiumRegions(): Promise<BasicRegion[]> {
  const response = await axios.get<{ data: BasicRegion[] }>(`${API_BASE}/regions`);
  return response.data.data;
}

export async function createStadium(input: NewStadium): Promise<Stadium> {
  const { cityId, ...body } = input;
  const response = await axios.post<{ data: Stadium }>(`${API_BASE}/cities/${cityId}/stadiums`, body);
  return response.data.data;
}
