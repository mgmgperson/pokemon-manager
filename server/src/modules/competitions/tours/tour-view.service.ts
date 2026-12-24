import type sqlite3 from 'sqlite3';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { RequestError } from '../../../infrastructure/http/request-error';
import type { TitleKind } from '../title-history/title-history.types';
import type { TourBattleRow, TourRow, TourSeriesRow, TourStopRow } from './tour.types';

// One saved tour as a page shows it: who, for what, and what happened at each stop.

export interface TourView {
  id: number;
  nickname: string | null;
  title: { kind: TitleKind; region_id: number | null; region_name: string | null } | null;
  host_region_id: number;
  host_region_name: string;
  starts_on: string;
  ends_on: string | null;
  /** Holder of a contested title first. */
  trainers: [{ id: number; name: string }, { id: number; name: string }];
  winner_id: number | null;
  series: { ordinal: number; wins_a: number; wins_b: number }[];
  /** Stops that were played, in order; reserve venues are left out. */
  stops: TourViewStop[];
}

export interface TourViewStop {
  ordinal: number;
  scheduled_on: string;
  venue_name: string;
  city_id: number;
  city_name: string;
  capacity: number | null;
  /** Map position from 0 to 1, from the bottom left. */
  x_coordinate: number | null;
  y_coordinate: number | null;
  series_ordinal: number | null;
  battles: { ordinal: number; winner_id: number; score_a: number | null; score_b: number | null }[];
}

type ViewRow = TourRow & {
  trainer_a_name: string;
  trainer_b_name: string;
  host_region_name: string;
  title_kind: TitleKind | null;
  title_region_id: number | null;
  title_region_name: string | null;
};
type StopRow = TourStopRow & {
  scheduled_on: string;
  city_id: number;
  x_coordinate: number | null;
  y_coordinate: number | null;
};

export function getTourView(selected: sqlite3.Database, tourId: number): Promise<TourView> {
  return withSaveConnection(selected, false, async (database) => {
    const { hasTitleHistory } = await inspectTitleHistorySchema(database);
    const tour = hasTitleHistory
      ? await queryOne<ViewRow>(
          database,
          `SELECT t.*, TRIM(COALESCE(a.fname,'')||' '||COALESCE(a.lname,'')) AS trainer_a_name,
            TRIM(COALESCE(b.fname,'')||' '||COALESCE(b.lname,'')) AS trainer_b_name,
            h.name AS host_region_name, s.kind AS title_kind, s.region_id AS title_region_id,
            r.name AS title_region_name
          FROM tour t JOIN trainer a ON a.id=t.trainer_a_id JOIN trainer b ON b.id=t.trainer_b_id
          JOIN region h ON h.id=t.host_region_id
          LEFT JOIN title_scope s ON s.id=t.contested_scope_id LEFT JOIN region r ON r.id=s.region_id
          WHERE t.id=?`,
          [tourId],
        )
      : undefined;
    if (!tour) throw new RequestError(404, 'Tour not found');
    const [series, stops, battles] = await Promise.all([
      queryAll<TourSeriesRow>(database, 'SELECT * FROM tour_series WHERE tour_id=? ORDER BY ordinal', [tourId]),
      queryAll<StopRow>(
        database,
        `SELECT p.*, c.id AS city_id, c.x_coordinate, c.y_coordinate FROM tour_stop p
          JOIN stadium v ON v.id=p.stadium_id JOIN city c ON c.id=v.city_id
          WHERE p.tour_id=? AND p.scheduled_on IS NOT NULL ORDER BY p.ordinal`,
        [tourId],
      ),
      queryAll<TourBattleRow>(
        database,
        'SELECT * FROM tour_battle WHERE tour_id=? ORDER BY series_id,ordinal',
        [tourId],
      ),
    ]);
    const viewStop = (stop: StopRow): TourViewStop => {
      const played = battles.filter((battle) => battle.stop_id === stop.id);
      return {
        ordinal: stop.ordinal,
        scheduled_on: stop.scheduled_on,
        venue_name: stop.venue_name,
        city_id: stop.city_id,
        city_name: stop.city_name,
        capacity: stop.capacity,
        x_coordinate: stop.x_coordinate,
        y_coordinate: stop.y_coordinate,
        series_ordinal: series.find((entry) => entry.id === played.at(0)?.series_id)?.ordinal ?? null,
        battles: played.map(({ ordinal, winner_id, score_a, score_b }) => ({ ordinal, winner_id, score_a, score_b })),
      };
    };
    return {
      id: tour.id,
      nickname: tour.nickname,
      title: tour.title_kind && {
        kind: tour.title_kind,
        region_id: tour.title_region_id,
        region_name: tour.title_region_name,
      },
      host_region_id: tour.host_region_id,
      host_region_name: tour.host_region_name,
      starts_on: tour.starts_on,
      ends_on: tour.ends_on,
      trainers: [
        { id: tour.trainer_a_id, name: tour.trainer_a_name },
        { id: tour.trainer_b_id, name: tour.trainer_b_name },
      ],
      winner_id: tour.winner_id,
      series: series.map(({ ordinal, wins_a, wins_b }) => ({ ordinal, wins_a, wins_b })),
      stops: stops.map(viewStop),
    };
  });
}
