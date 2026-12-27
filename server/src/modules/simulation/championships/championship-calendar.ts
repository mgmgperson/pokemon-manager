import { addTourDays } from '../../../generators/tours/tourResults';

// When championships are held. A season runs from November to October.

/** Monday of the month a championship starts on: early is the first, mid the second, late the third. */
const EARLY = 0;
const MID = 1;
const LATE = 2;

/** The author's calendar (Schedule&Tours.txt), as month and Monday. */
const HELD_IN: Record<string, readonly { month: number; monday: number }[] | undefined> = {
  Kanto: [{ month: 1, monday: MID }, { month: 7, monday: MID }],
  Johto: [{ month: 3, monday: MID }, { month: 9, monday: MID }],
  Hoenn: [{ month: 4, monday: EARLY }, { month: 9, monday: LATE }],
  Sinnoh: [{ month: 8, monday: MID }],
  Unova: [{ month: 12, monday: LATE }, { month: 6, monday: EARLY }],
  Kalos: [{ month: 11, monday: MID }],
  Alola: [{ month: 2, monday: EARLY }, { month: 8, monday: EARLY }],
  Alaken: [{ month: 5, monday: EARLY }],
  Haypi: [{ month: 6, monday: LATE }],
  Tunod: [{ month: 1, monday: MID }, { month: 8, monday: EARLY }],
  Galar: [{ month: 4, monday: MID }, { month: 10, monday: MID }],
  Archenland: [{ month: 4, monday: LATE }, { month: 10, monday: EARLY }],
};

/** Every region that holds championships. */
export const HOST_REGIONS: readonly string[] = Object.keys(HELD_IN);

/** Archenland joined in 2036, so its championship is not in the save until the first season is planned. */
export const NEW_CHAMPIONSHIP = { region: 'Archenland', name: 'Reborn Conference', code: 'reborn_conf', month: 4 };

export const QUALIFYING_ROUNDS = 5;
/** Days after the first, one battle a day until the last 16 and a rest day between the last rounds. */
const QUALIFYING_DAY = 0;
const GROUP_DAY = QUALIFYING_DAY + QUALIFYING_ROUNDS;
const KNOCKOUT_DAY: Record<number, number> = { 128: 8, 64: 9, 32: 10, 16: 11, 8: 13, 4: 15, 2: 17 };

export interface Championship {
  start_date: string;
  end_date: string;
}

export const qualifyingDate = ({ start_date: start }: Championship, round: number): string =>
  addTourDays(start, QUALIFYING_DAY + round - 1);
export const groupDate = ({ start_date: start }: Championship, round: number): string =>
  addTourDays(start, GROUP_DAY + round - 1);
export const knockoutDate = ({ start_date: start }: Championship, trainersLeft: number): string =>
  addTourDays(start, KNOCKOUT_DAY[trainersLeft]);

export const overlaps = (a: Championship, b: Championship): boolean =>
  a.start_date <= b.end_date && b.start_date <= a.end_date;

const isoDate = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

function mondayOf(year: number, month: number, monday: number): string {
  const first = new Date(`${isoDate(year, month, 1)}T00:00:00.000Z`).getUTCDay();
  return isoDate(year, month, 1 + ((8 - first) % 7) + 7 * monday);
}

/** The season's first and last day around a date. */
export function seasonOf(date: string): { from: string; to: string } {
  const ends = Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) >= 11 ? 1 : 0);
  return { from: isoDate(ends - 1, 11, 1), to: isoDate(ends, 10, 31) };
}

/** What a region still holds this season from a date on, first one first. */
export function championshipsFrom(date: string, regionName: string): Championship[] {
  const lastYear = Number(seasonOf(date).to.slice(0, 4));
  return (HELD_IN[regionName] ?? [])
    .map(({ month, monday }) => {
      const start = mondayOf(month >= 11 ? lastYear - 1 : lastYear, month, monday);
      return { start_date: start, end_date: addTourDays(start, KNOCKOUT_DAY[2]) };
    })
    .filter(({ start_date: start }) => start >= date)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}
