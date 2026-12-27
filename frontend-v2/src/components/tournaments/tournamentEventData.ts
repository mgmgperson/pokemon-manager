import axios from 'axios';
import type { TournamentEventDetail, TournamentMatch } from '../../types/tournament';
import { API_BASE } from '../../utils/api';

export type StageType = 'swiss' | 'group' | 'single_elim';

export async function fetchEvent(eventId: string): Promise<TournamentEventDetail> {
  return (await axios.get<{ data: TournamentEventDetail }>(`${API_BASE}/tournaments/events/${eventId}`)).data.data;
}

/** One kind of stage at a time: a whole championship has about 1,600 matches. */
export async function fetchEventMatches(eventId: string, stage: StageType): Promise<TournamentMatch[]> {
  const url = `${API_BASE}/tournaments/events/${eventId}/matches`;
  return (await axios.get<{ data: TournamentMatch[] }>(url, { params: { stage } })).data.data;
}
