import axios from 'axios';
import type { GameState } from '../types/gamestate';
import { API_BASE } from './api';

/** The open save's date and played trainer; cached under ['gameState']. */
export async function fetchGameState(): Promise<GameState> {
  return (await axios.get<{ data: GameState }>(`${API_BASE}/game_state/home`)).data.data;
}

/** Whole years on a game date; null when either date lacks a day. */
export function ageOn(birthdate: string | null | undefined, date: string | undefined): number | null {
  const [born, now] = [birthdate, date].map((value) => value?.slice(0, 10) ?? '');
  if (born.length < 10 || now.length < 10) return null;
  const hadBirthday = now.slice(5) >= born.slice(5);
  return Number(now.slice(0, 4)) - Number(born.slice(0, 4)) - (hadBirthday ? 0 : 1);
}
