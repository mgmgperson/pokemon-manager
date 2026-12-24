import { readDataFile } from '../../../infrastructure/data-files';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { scopeKey } from '../title-history/title-history.validation';
import type { TourState } from './tour.repository';

// Title tours the author has already written down (Pokenotes, "Most Watched Tours"), seats taken
// without a tour, and years a trainer sat out. Drafts keep to these instead of drawing their own.

interface KnownTourRecord {
  name: string;
  year: number;
  month: number;
  title: TitleScopeKey['kind'];
  region: string | null;
  /** The holder won; otherwise the title changed hands. */
  defence?: boolean;
  winner: string;
  loser: string;
  /** Null when the notes do not say. */
  host: string | null;
  /** The author's series scores, the winner's wins first. */
  series: [number, number][];
}
interface KnownTourFile {
  tours: KnownTourRecord[];
  /** Seats the trainer was given that year after the holder retired, moved up or was banned. */
  untoured: { trainer: string; year: number; title: TitleScopeKey['kind']; region: string }[];
  away: { trainer: string; years: number[] }[];
}
const KNOWN: KnownTourFile = readDataFile('reference/known-tours.json');

export interface KnownTour {
  name: string;
  year: number;
  month: number;
  scope: TitleScopeKey;
  defence: boolean;
  winnerId: number;
  loserId: number;
  hostRegionId: number | null;
  series: [number, number][];
}

export interface KnownTours {
  tours: KnownTour[];
  isUntoured: (trainerId: number | null, scope: TitleScopeKey, year: number) => boolean;
  isAway: (trainerId: number, year: number) => boolean;
}

/** Leaves out tours whose trainers or region a save does not have. */
export function knownTours({ title }: TourState): KnownTours {
  const trainerId = (name: string): number | undefined => title.trainers.find((trainer) => trainer.name === name)?.id;
  const regionId = (name: string | null): number | null => title.regions.find((region) => region.name === name)?.id ?? null;
  const tours = KNOWN.tours.flatMap((tour): KnownTour[] => {
    const [winnerId, loserId, region] = [trainerId(tour.winner), trainerId(tour.loser), regionId(tour.region)];
    if (winnerId === undefined || loserId === undefined || (tour.region !== null && region === null)) return [];
    const { name, year, month, defence = false, series } = tour;
    return [{ name, year, month, scope: { kind: tour.title, region_id: region }, defence, winnerId, loserId, hostRegionId: regionId(tour.host), series }];
  });
  const away = new Map(KNOWN.away.map((entry) => [trainerId(entry.trainer), entry.years]));
  const seatOf = (id: number, scope: TitleScopeKey, year: number): string => [id, scopeKey(scope), year].join(':');
  const untoured = new Set(
    KNOWN.untoured.flatMap(({ trainer, title: kind, region, year }) => {
      const id = trainerId(trainer);
      return id === undefined ? [] : [seatOf(id, { kind, region_id: regionId(region) }, year)];
    }),
  );
  const isUntoured: KnownTours['isUntoured'] = (id, scope, year) => id !== null && untoured.has(seatOf(id, scope, year));
  return { tours, isUntoured, isAway: (id, year) => away.get(id)?.includes(year) ?? false };
}
