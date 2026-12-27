import axios from 'axios';
import type { GameState } from '../types/gamestate';
import { API_BASE } from './api';

/** The open save's date and played trainer; cached under ['gameState']. */
export async function fetchGameState(): Promise<GameState> {
  return (await axios.get<{ data: GameState }>(`${API_BASE}/game_state/home`)).data.data;
}
