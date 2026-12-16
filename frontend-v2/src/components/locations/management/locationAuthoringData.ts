import axios from 'axios';
import type { CityRecord, MapPoint } from '../../cities/management/cityManagementData';
import { API_BASE } from '../../../utils/api';

export interface AuthoringContext {
  region: { id: number; name: string; population: number };
  saveKey: string;
  snapshot: string;
  mapVersion: string | null;
  assignedPopulation: number;
  remainingPopulation: number;
  locations: Array<{ id: number; name: string; population: number | null; polygon: MapPoint[] | null }>;
  cities: CityRecord[];
}
export interface EditableLocationDraft {
  key: string; name: string; weight: string; polygon: MapPoint[]; description: string;
  cityIds: number[]; exactCityPopulation: boolean;
}
export interface LocationDraftBundle {
  version: 1; saveKey: string; regionId: number; mapVersion: string | null;
  populationBudget: string; seed: string; variation: string; drafts: EditableLocationDraft[];
}
export interface AuthoringRequest {
  regionId: number; snapshot: string; populationBudget: number; seed: string; variation: number;
  drafts: Array<Omit<EditableLocationDraft, 'weight'> & { weight: number }>;
}
export interface AuthoringPreview {
  request: AuthoringRequest; reviewToken: string; remainingPopulation: number;
  locations: Array<{ key: string; name: string; population: number; minimumPopulation: number }>;
}
const API = `${API_BASE}/location-management`;
export async function fetchAuthoringContext(regionId: number): Promise<AuthoringContext> {
  return (await axios.get<{ data: AuthoringContext }>(`${API}/regions/${regionId}`)).data.data;
}
export async function previewLocationDrafts(context: AuthoringContext, bundle: LocationDraftBundle): Promise<AuthoringPreview> {
  const request: AuthoringRequest = { regionId: context.region.id, snapshot: context.snapshot,
    populationBudget: Number(bundle.populationBudget), seed: bundle.seed, variation: Number(bundle.variation) / 100,
    drafts: bundle.drafts.map(draft => ({ ...draft, weight: Number(draft.weight) })) };
  return (await axios.post<{ data: AuthoringPreview }>(`${API}/preview`, request)).data.data;
}
export async function applyLocationDrafts(preview: AuthoringPreview): Promise<Array<{ id: number; name: string; population: number }>> {
  return (await axios.post<{ data: Array<{ id: number; name: string; population: number }> }>(`${API}/apply`,
    { ...preview.request, reviewToken: preview.reviewToken })).data.data;
}
export function blankLocationBundle(context: AuthoringContext): LocationDraftBundle {
  return { version: 1, saveKey: context.saveKey, regionId: context.region.id, mapVersion: context.mapVersion,
    populationBudget: '', seed: 'locations-1', variation: '0', drafts: [] };
}
export function locationDraftStorageKey(context: AuthoringContext): string {
  return `location-management:v1:${context.saveKey}:${context.region.id}`;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid draft JSON object.');
  return value as Record<string, unknown>;
}
function field(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid draft text field.');
  return value;
}
export function parseLocationBundle(value: unknown, context: AuthoringContext): LocationDraftBundle {
  const bundle = object(value);
  if (bundle.version !== 1 || bundle.saveKey !== context.saveKey || bundle.regionId !== context.region.id) {
    throw new Error('This draft belongs to another save/region or an unsupported version.');
  }
  if (bundle.mapVersion !== null && typeof bundle.mapVersion !== 'string') throw new Error('Invalid map version.');
  if (!Array.isArray(bundle.drafts) || bundle.drafts.length > 200) throw new Error('Drafts must contain at most 200 locations.');
  const keys = new Set<string>();
  const drafts = bundle.drafts.map((value: unknown): EditableLocationDraft => {
    const draft = object(value), key = field(draft.key, 80);
    if (!key || keys.has(key)) throw new Error('Invalid or repeated draft key.');
    keys.add(key);
    if (typeof draft.exactCityPopulation !== 'boolean' || !Array.isArray(draft.cityIds)
      || !draft.cityIds.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('Invalid city-floor selection.');
    if (!Array.isArray(draft.polygon) || draft.polygon.length > 500) throw new Error('Invalid polygon vertices.');
    const polygon = draft.polygon.map((value: unknown): MapPoint => {
      const point = object(value);
      if (typeof point.x !== 'number' || typeof point.y !== 'number'
        || ![point.x, point.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) throw new Error('Invalid normalized point.');
      return { x: point.x, y: point.y };
    });
    return { key, name: field(draft.name, 200), weight: field(draft.weight, 100), description: field(draft.description, 4000),
      polygon, cityIds: draft.cityIds, exactCityPopulation: draft.exactCityPopulation };
  });
  return { version: 1, saveKey: context.saveKey, regionId: context.region.id, mapVersion: bundle.mapVersion,
    populationBudget: field(bundle.populationBudget, 100), seed: field(bundle.seed, 200), variation: field(bundle.variation, 100), drafts };
}
export function exportLocationBundle(bundle: LocationDraftBundle): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `location-drafts-${bundle.regionId}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
