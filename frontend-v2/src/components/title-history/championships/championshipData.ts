import axios from 'axios';
import { API_BASE } from '../../../utils/api';

const API = `${API_BASE}/championships`;

export interface Entrant {
  id: number;
  name: string;
  region_id: number;
  region: string;
  reason: string;
}
export interface BracketMatch {
  /** Places in `entrants`. */
  a: number;
  b: number;
  winner: number;
  loser_score: number;
}
export interface Edition {
  event_id: number;
  label: string;
  year: number;
  month: number;
  region_id: number;
  region: string;
  winner_id: number;
  /** The winner and everyone in the author's notes. */
  fixed_ids: number[];
  /** In bracket order. */
  entrants: Entrant[];
  /** The round of 32 first, the final last. */
  rounds: BracketMatch[][];
}
export interface DraftRequest {
  from: number;
  to: number;
  region_id?: number;
  outsider_scale: number;
  seed: string;
  redraw?: { event_id: number; others: { event_id: number; trainer_ids: number[] }[] };
}

export async function draftChampionships(request: DraftRequest): Promise<Edition[]> {
  return (await axios.post<{ data: Edition[] }>(`${API}/draft`, request)).data.data;
}

export async function fetchEntrantOptions(eventId: number): Promise<Entrant[]> {
  return (await axios.post<{ data: Entrant[] }>(`${API}/options`, { event_id: eventId })).data.data;
}

/** Puts a trainer in one place; someone already in the bracket trades places instead. */
export function placeEntrant(edition: Edition, place: number, entrant: Entrant): Edition {
  const replaced = edition.entrants[place];
  const entrants = edition.entrants.map((entry, index) => {
    if (index === place) return entrant;
    return entry.id === entrant.id ? replaced : entry;
  });
  return { ...edition, entrants };
}

/** Trainers drafted into another championship in the same month, or the same region that year. */
export function takenElsewhere(edition: Edition, drafted: readonly Edition[]): Set<number> {
  const clashes = drafted.filter(
    (other) =>
      other.event_id !== edition.event_id &&
      other.year === edition.year &&
      (other.region_id === edition.region_id || other.month === edition.month),
  );
  return new Set(clashes.flatMap((other) => other.entrants.map((entry) => entry.id)));
}
