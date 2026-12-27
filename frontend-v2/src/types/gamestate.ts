export interface GameState {
  id: number;
  active_trainer_id: number;
  active_location_id: number;
  trainer_fname: string;
  trainer_lname: string;
  location_name: string;
  region_name: string;
  current_date: string;
  current_time: string;
  /** The open save as the save list has it. */
  save: { code: string; name: string | null };
  /** Whether days are being played right now, from any tab. */
  playing: boolean;
}
