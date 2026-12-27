import axios from 'axios';
import { API_BASE } from '../../utils/api';
import { stakes, type TourListEntry } from '../tours/tourViewData';

type EventStatus = 'scheduled' | 'ongoing' | 'completed' | 'canceled';

interface CalendarChampionship {
  id: number;
  name: string;
  region_name: string | null;
  starts_on: string;
  ends_on: string | null;
  status: EventStatus;
  winner_id: number | null;
  winner_name: string | null;
  /** 1 when the played trainer is, or was, in it. */
  entered: number;
  stage: string | null;
  entrants: number;
}

export interface SeasonCalendar {
  date: string;
  season: { from: string; to: string };
  championships: CalendarChampionship[];
  tours: (TourListEntry & { status: EventStatus })[];
  match_today: string | null;
}

export interface CalendarEvent {
  key: string;
  link: string;
  name: string;
  /** Where a championship is, or what a tour is for. */
  about: string;
  starts_on: string;
  ends_on: string | null;
  status: EventStatus;
  entered: boolean;
  /** How far it has got, before there is a winner. */
  progress: string | null;
  winner: { id: number; name: string } | null;
}

/** A season by the year it ends in, or the save's own. */
export async function fetchCalendar(season: number | null): Promise<SeasonCalendar> {
  return (await axios.get<{ data: SeasonCalendar }>(`${API_BASE}/sim/calendar`, { params: { season: season ?? undefined } })).data.data;
}

function championshipEvent(championship: CalendarChampionship): CalendarEvent {
  const { id, name, region_name: region, stage, entrants, status, winner_id: winnerId, winner_name: winnerName } = championship;
  const progress = { scheduled: `${entrants} signed up`, ongoing: stage, completed: null, canceled: 'Canceled' }[status];
  return {
    ...championship,
    key: `championship ${id}`,
    link: `/tournaments/events/${String(id)}`,
    name,
    about: region ?? '',
    entered: championship.entered === 1,
    progress,
    winner: winnerId !== null && winnerName !== null ? { id: winnerId, name: winnerName } : null,
  };
}

function tourEvent(tour: SeasonCalendar['tours'][number]): CalendarEvent {
  const winnerName = tour.winner_id === tour.trainer_a_id ? tour.trainer_a_name : tour.trainer_b_name;
  return {
    key: `tour ${tour.id}`,
    link: `/tours/${String(tour.id)}`,
    name: `${tour.trainer_a_name} vs ${tour.trainer_b_name}`,
    about: stakes(tour.title_kind, tour.title_region_name),
    starts_on: tour.starts_on,
    ends_on: tour.ends_on,
    status: tour.status,
    entered: false,
    progress: null,
    winner: tour.winner_id === null ? null : { id: tour.winner_id, name: winnerName },
  };
}

/** The season's championships and tours together, first one first. */
export const calendarEvents = ({ championships, tours }: SeasonCalendar): CalendarEvent[] =>
  [...championships.map(championshipEvent), ...tours.map(tourEvent)].sort((a, b) => a.starts_on.localeCompare(b.starts_on));

const shortDay = (date: string): string =>
  new Date(`${date.slice(0, 7)}-${date.slice(8, 10) || '01'}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: date.length > 7 ? 'numeric' : undefined,
    timeZone: 'UTC',
  });

/** "Sep 8 – Sep 25", or "Aug" for one saved by month only. */
export const formatDays = ({ starts_on: starts, ends_on: ends }: Pick<CalendarEvent, 'starts_on' | 'ends_on'>): string =>
  ends === null || ends === starts ? shortDay(starts) : `${shortDay(starts)} – ${shortDay(ends)}`;
