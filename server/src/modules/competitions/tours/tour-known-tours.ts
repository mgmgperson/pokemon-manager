import { readDataFile } from '../../../infrastructure/data-files';
import type { TitleScopeKey } from '../title-history/title-history.types';
import type { TourState } from './tour.repository';

// Title tours the author has already written down (Pokenotes, "Most Watched Tours"), and years a
// trainer sat out. Drafts keep to these instead of drawing their own.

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
}
const KNOWN: { tours: KnownTourRecord[]; away: { trainer: string; years: number[] }[] } = readDataFile('reference/known-tours.json');

export interface KnownTour {
  name: string;
  year: number;
  month: number;
  scope: TitleScopeKey;
  defence: boolean;
  winnerId: number;
  loserId: number;
  hostRegionId: number | null;
}

export interface KnownTours {
  tours: KnownTour[];
  isAway: (trainerId: number, year: number) => boolean;
}

/** Leaves out tours whose trainers or region a save does not have. */
export function knownTours({ title }: TourState): KnownTours {
  const trainerId = (name: string): number | undefined => title.trainers.find((trainer) => trainer.name === name)?.id;
  const regionId = (name: string | null): number | null => title.regions.find((region) => region.name === name)?.id ?? null;
  const tours = KNOWN.tours.flatMap((tour): KnownTour[] => {
    const [winnerId, loserId, region] = [trainerId(tour.winner), trainerId(tour.loser), regionId(tour.region)];
    if (winnerId === undefined || loserId === undefined || (tour.region !== null && region === null)) return [];
    const { name, year, month, defence = false } = tour;
    return [{ name, year, month, scope: { kind: tour.title, region_id: region }, defence, winnerId, loserId, hostRegionId: regionId(tour.host) }];
  });
  const away = new Map(KNOWN.away.map((entry) => [trainerId(entry.trainer), entry.years]));
  return { tours, isAway: (id, year) => away.get(id)?.includes(year) ?? false };
}
