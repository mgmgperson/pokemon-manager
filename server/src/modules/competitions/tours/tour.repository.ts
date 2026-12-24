import { contentDigest } from '../../../infrastructure/database/save-connection';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { MIN_TOUR_VENUE_CITY_POPULATION } from '../../../generators/tours/tourPath';
import { readTitleState } from '../title-history/title-history.repository';
import { readSavedTitleDraft, type SavedTitleDraft } from '../title-history/title-history.drafts';
import { savedScope } from '../title-history/title-history.lookup';
import type { TitleScopeKey, TitleState } from '../title-history/title-history.types';
import { scopeKey } from '../title-history/title-history.validation';
import { readAuthorNotes, type AuthorNotes } from './tour-author-notes';
import { readTourReignDrafts, type TourReignDraft } from './tour-reign-draft.repository';
import type {
  TourBattleRow,
  TourRow,
  TourSeriesRow,
  TourStopRow,
  TourVenue,
  TourVenueCity,
} from './tour.types';
import type { TourDraft, TourRecord, TourReignLink } from './tour.validation';

export interface TourBooking {
  tour_id: number;
  stadium_id: number;
  scheduled_on: string;
}

export interface TourState {
  title: TitleState;
  snapshot: string;
  venues: TourVenue[];
  tours: TourRow[];
  previous: TourRecord | null;
  previousLinks: TourReignLink[];
  bookings: TourBooking[];
  venueCities: TourVenueCity[];
  reignDraftsReady: boolean;
  pendingReigns: TourReignDraft[];
  history: SavedTitleDraft | null;
  /** Guides drafting only, so it is not part of the snapshot. */
  notes: AuthorNotes;
}

const venueRowsSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    name: z.string().trim().min(1),
    city_name: z.string().trim().min(1),
    region_id: z.number().int().positive(),
    capacity: z.number().int().nonnegative().nullable(),
  }),
);

const scopeOf = (title: TitleState, scopeId: number | null): TitleScopeKey | null => {
  const scope = title.scopes.find((entry) => entry.id === scopeId);
  return scope ? { kind: scope.kind, region_id: scope.region_id } : null;
};

const ordinalOf = (rows: readonly { id: number; ordinal: number }[], id: number): number => {
  const row = rows.find((entry) => entry.id === id);
  if (!row) throw new Error(`Tour child row ${id} is missing`);
  return row.ordinal;
};

export async function readTourRecord(
  database: sqlite3.Database,
  row: TourRow,
  title: TitleState,
): Promise<TourRecord> {
  const [series, stops, battles] = await Promise.all([
    queryAll<TourSeriesRow>(
      database,
      'SELECT * FROM tour_series WHERE tour_id=? ORDER BY ordinal',
      [row.id],
    ),
    queryAll<TourStopRow>(database, 'SELECT * FROM tour_stop WHERE tour_id=? ORDER BY ordinal', [
      row.id,
    ]),
    queryAll<TourBattleRow>(
      database,
      'SELECT * FROM tour_battle WHERE tour_id=? ORDER BY series_id,ordinal',
      [row.id],
    ),
  ]);
  const { contested_scope_id, ...tour } = row;
  return {
    tour: {
      ...tour,
      series_best_of: 3,
      battle_best_of: 9,
      contested_scope: scopeOf(title, contested_scope_id),
    },
    series: series.map(({ ordinal, wins_a, wins_b }) => ({
      ordinal,
      wins_a,
      wins_b,
      source: 'persisted',
    })),
    stops: stops.map(({ ordinal, stadium_id, scheduled_on, venue_name, city_name, capacity }) => ({
      ordinal,
      stadium_id,
      scheduled_on,
      venue_name,
      city_name,
      capacity,
    })),
    battles: battles
      .map(({ series_id, stop_id, ordinal, daily_slot, winner_id, score_a, score_b }) => ({
        series_ordinal: ordinalOf(series, series_id),
        stop_ordinal: ordinalOf(stops, stop_id),
        ordinal,
        daily_slot,
        winner_id,
        score_a,
        score_b,
        source: 'persisted' as const,
      }))
      .sort((a, b) => a.series_ordinal - b.series_ordinal || a.ordinal - b.ordinal),
    dates_source: 'persisted',
  };
}

function linksOfTour(title: TitleState, tourId: number | null): TourReignLink[] {
  if (tourId === null) return [];
  return title.reigns.flatMap((reign) => {
    const scope = scopeOf(title, reign.scope_id);
    if (!scope) return [];
    return (['acquisition', 'ending'] as const)
      .filter((role) => reign[`${role}_tour_id`] === tourId)
      .map((role) => ({ scope, key: `reign-${reign.id}`, role }));
  });
}

function readTourRows(database: sqlite3.Database, schemaReady: boolean) {
  const whenReady = <T>(query: () => Promise<T[]>): Promise<T[]> =>
    schemaReady ? query() : Promise.resolve([]);
  return Promise.all([
    queryAll<TourVenue>(
      database,
      `SELECT s.id,s.name,s.capacity,c.id AS city_id,c.name AS city_name,c.region_id,c.population,c.x_coordinate,c.y_coordinate FROM stadium s JOIN city c ON c.id=s.city_id ORDER BY s.id`,
    ),
    whenReady(() => queryAll<TourRow>(database, 'SELECT * FROM tour ORDER BY id')),
    whenReady(() =>
      queryAll<TourBooking>(
        database,
        'SELECT tour_id,stadium_id,scheduled_on FROM tour_stop WHERE scheduled_on IS NOT NULL ORDER BY tour_id,ordinal',
      ),
    ),
    queryAll<TourVenueCity>(
      database,
      `SELECT id,name,region_id,population,x_coordinate,y_coordinate FROM city c
      WHERE population>=? AND NOT EXISTS(SELECT 1 FROM stadium s WHERE s.city_id=c.id) ORDER BY id`,
      [MIN_TOUR_VENUE_CITY_POPULATION],
    ),
  ] as const);
}

export async function readTourState(
  database: sqlite3.Database,
  tourId: number | null,
): Promise<TourState> {
  const title = await readTitleState(database);
  const { hasTourReignDrafts: reignDraftsReady } = await inspectTitleHistorySchema(database);
  const [pendingReigns, history, notes] = await Promise.all([
    readTourReignDrafts(database),
    readSavedTitleDraft(database, title.saveKey),
    readAuthorNotes(database, title.saveKey),
  ]);
  const [venues, tours, bookings, venueCities] = await readTourRows(database, title.schemaReady);
  venueRowsSchema.parse(venues);
  const target = tours.find((tour) => tour.id === tourId);
  const previous = target ? await readTourRecord(database, target, title) : null;
  const previousLinks = linksOfTour(title, tourId);
  const state = {
    title,
    venues,
    tours,
    previous,
    previousLinks,
    bookings,
    venueCities,
    reignDraftsReady,
    pendingReigns,
    history,
    notes,
  };
  const snapshot = contentDigest([
    title.snapshot,
    venues,
    tours,
    previous,
    previousLinks,
    bookings,
    venueCities,
    pendingReigns,
    history,
  ]);
  return { ...state, snapshot };
}

const insertId = async (
  database: sqlite3.Database,
  sql: string,
  parameters: readonly unknown[],
): Promise<number> => (await runStatement(database, sql, [...parameters])).lastInsertId;

async function contestedScopeId(
  database: sqlite3.Database,
  scope: TitleScopeKey | null,
): Promise<number | null> {
  if (!scope) return null;
  const existing = await queryOne<{ id: number }>(
    database,
    'SELECT id FROM title_scope WHERE kind=? AND region_id IS ?',
    [scope.kind, scope.region_id],
  );
  return (
    existing?.id ??
    insertId(database, 'INSERT INTO title_scope(kind,region_id) VALUES (?,?)', [
      scope.kind,
      scope.region_id,
    ])
  );
}

async function writeTourRow(database: sqlite3.Database, draft: TourDraft): Promise<number> {
  const { id, contested_scope, ...fields } = draft.record.tour;
  const values = {
    ...fields,
    contested_scope_id: await contestedScopeId(database, contested_scope),
  };
  const columns = Object.keys(values);
  const parameters = Object.values(values);
  if (id === null) {
    const placeholders = columns.map(() => '?').join(',');
    return insertId(
      database,
      `INSERT INTO tour(${columns.join(',')}) VALUES (${placeholders})`,
      parameters,
    );
  }
  const assignments = columns.map((column) => column + '=?').join(',');
  await runStatement(database, `UPDATE tour SET ${assignments} WHERE id=?`, [...parameters, id]);
  return id;
}

async function insertNewVenues(
  database: sqlite3.Database,
  draft: TourDraft,
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const venue of draft.new_venues ?? []) {
    const venueId = await insertId(
      database,
      'INSERT INTO stadium(name,type,capacity,city_id) VALUES (?,NULL,?,?)',
      [venue.name, venue.capacity, venue.city_id],
    );
    ids.set(venue.key, venueId);
  }
  return ids;
}

/** Writes the reviewed tour, replacing its child ledger; the tour id stays stable. */
export async function persistTourRecord(
  database: sqlite3.Database,
  draft: TourDraft,
): Promise<number> {
  const newVenueIds = await insertNewVenues(database, draft);
  const tourId = await writeTourRow(database, draft);
  for (const table of ['tour_battle', 'tour_stop', 'tour_series']) {
    await runStatement(database, `DELETE FROM ${table} WHERE tour_id=?`, [tourId]);
  }
  const seriesIds = new Map<number, number>();
  for (const series of draft.record.series) {
    const seriesId = await insertId(
      database,
      'INSERT INTO tour_series(tour_id,ordinal,wins_a,wins_b) VALUES (?,?,?,?)',
      [tourId, series.ordinal, series.wins_a, series.wins_b],
    );
    seriesIds.set(series.ordinal, seriesId);
  }
  const stopIds = new Map<number, number>();
  for (const stop of draft.record.stops) {
    const stadiumId = stop.stadium_id ?? newVenueIds.get(stop.venue_key ?? '');
    const stopId = await insertId(
      database,
      'INSERT INTO tour_stop(tour_id,ordinal,stadium_id,scheduled_on,venue_name,city_name,capacity) VALUES (?,?,?,?,?,?,?)',
      [
        tourId,
        stop.ordinal,
        stadiumId,
        stop.scheduled_on,
        stop.venue_name,
        stop.city_name,
        stop.capacity,
      ],
    );
    stopIds.set(stop.ordinal, stopId);
  }
  for (const battle of draft.record.battles) {
    await runStatement(
      database,
      'INSERT INTO tour_battle(tour_id,series_id,stop_id,ordinal,daily_slot,winner_id,score_a,score_b) VALUES (?,?,?,?,?,?,?,?)',
      [
        tourId,
        seriesIds.get(battle.series_ordinal),
        stopIds.get(battle.stop_ordinal),
        battle.ordinal,
        battle.daily_slot,
        battle.winner_id,
        battle.score_a,
        battle.score_b,
      ],
    );
  }
  return tourId;
}

/** Points reign boundaries at the tour. `ids` maps newly written draft keys to reign ids. */
export async function persistTourLinks(
  database: sqlite3.Database,
  tourId: number,
  links: readonly TourReignLink[],
  ids: ReadonlyMap<string, number>,
): Promise<void> {
  for (const role of ['acquisition', 'ending'] as const) {
    await runStatement(
      database,
      `UPDATE title_reign SET ${role}_tour_id=NULL WHERE ${role}_tour_id=?`,
      [tourId],
    );
  }
  const state = await readTitleState(database);
  for (const link of links) {
    const scopeId = savedScope(state, link.scope)?.id;
    const reignId =
      ids.get(`${scopeKey(link.scope)}:${link.key}`) ??
      state.reigns.find((reign) => reign.scope_id === scopeId && link.key === `reign-${reign.id}`)
        ?.id;
    const updated = await runStatement(
      database,
      `UPDATE title_reign SET ${link.role}_tour_id=? WHERE id=? AND scope_id=?`,
      [tourId, reignId, scopeId],
    );
    if (updated.changes !== 1) throw new Error('Reign link changed during application');
  }
}
