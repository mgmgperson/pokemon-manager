import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { RequestError } from '../../../infrastructure/http/request-error';
import { listTours, type TourListRow } from '../../competitions/tours/tour.service';
import { findLatestGameState } from '../../gameplay/game-state/game-state.repository';
import { seasonOf } from '../championships/championship-calendar';
import { stageName } from '../names';
import { findOwnMatch, findSeasonChampionships, type OwnMatch, type ScheduledChampionship } from './calendar.repository';

/** More than a season ever holds. */
const EVERY_TOUR = 1000;

export interface SeasonCalendar {
  /** The save's date. */
  date: string;
  season: { from: string; to: string };
  championships: (Omit<ScheduledChampionship, 'stage_type' | 'stage_participants'> & { stage: string | null })[];
  tours: TourListRow[];
  /** The played trainer's match today, not played yet. */
  match_today: string | null;
}

export const describeMatch = ({ tournament, stage_type: type, stage_participants: size, opponent_name: opponent }: OwnMatch): string =>
  `${tournament}, ${stageName(type, size)}: against ${opponent}`;

/** Everything held in one season, by the year it ends in; the save's own season unless asked otherwise. */
export async function getSeasonCalendar(selected: sqlite3.Database, query: unknown): Promise<SeasonCalendar> {
  const { season: ends } = z.object({ season: z.coerce.number().int().min(1000).max(9999).optional() }).parse(query);
  const game = await findLatestGameState(selected);
  if (!game) throw new RequestError(404, 'This save has no date');
  const season = seasonOf(ends === undefined ? game.current_date : `${ends}-01-01`);
  const championships = await findSeasonChampionships(selected, season, game.active_trainer_id);
  const { tours } = await listTours(selected, { page: 1, pageSize: EVERY_TOUR, startsFrom: season.from, startsTo: season.to });
  const match = await findOwnMatch(selected, game.active_trainer_id, game.current_date);
  return {
    date: game.current_date,
    season,
    championships: championships.map(({ stage_type: type, stage_participants: size, ...championship }) => ({
      ...championship,
      stage: type === null ? null : stageName(type, size),
    })),
    tours,
    match_today: match && describeMatch(match),
  };
}
