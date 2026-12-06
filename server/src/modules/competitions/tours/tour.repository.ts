import sqlite3 from 'sqlite3';
import { queryAll, queryOne, runStatement } from '../../../infrastructure/database/sqlite';
import { readTitleState, scopeKey, titleDigest } from '../title-history/title-history.repository';
import type { TitleState } from '../title-history/title-history.types';
import type {
  TourBattleRow,
  TourDraft,
  TourRecord,
  TourReignLink,
  TourRow,
  TourSeriesRow,
  TourStopRow,
  TourVenue,
  TourVenueCity,
} from './tour.types';
import { MIN_TOUR_VENUE_CITY_POPULATION } from '../../../generators/tours/tourPath';
import { z } from 'zod';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { readSavedTitleDraft, type SavedTitleDraft } from '../title-history/title-history.drafts';
import { readTourReignDrafts, type TourReignDraft } from './tour-reign-draft.repository';

export interface CupStage {
  id: number;
  fixture_kind: string;
}
export interface CupMember {
  participant_id: number;
  stage_event_id: number;
  trainer_id: number | null;
}
export interface TourState {
  title: TitleState;
  snapshot: string;
  venues: TourVenue[];
  tours: TourRow[];
  stages: CupStage[];
  members: CupMember[];
  previous: TourRecord | null;
  previousLinks: TourReignLink[];
  bookings: Array<{ tour_id: number; stadium_id: number; scheduled_on: string }>;
  venueCities: TourVenueCity[];
  reignDraftsReady?: boolean;
  pendingReigns?: TourReignDraft[];
  history?: SavedTitleDraft | null;
}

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
  const scope = title.scopes.find((scope) => scope.id === contested_scope_id);
  return {
    tour: {
      ...tour,
      series_best_of: 3,
      battle_best_of: 9,
      contested_scope: scope ? { kind: scope.kind, region_id: scope.region_id } : null,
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
        series_ordinal: series.find((series) => series.id === series_id)!.ordinal,
        stop_ordinal: stops.find((stop) => stop.id === stop_id)!.ordinal,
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

export async function readTourState(
  database: sqlite3.Database,
  tourId: number | null,
): Promise<TourState> {
  const title = await readTitleState(database);
  const reignDraftsReady = (await inspectTitleHistorySchema(database)).hasTourReignDrafts;
  const [pendingReigns, history] = await Promise.all([
    readTourReignDrafts(database),
    readSavedTitleDraft(database, title.saveKey),
  ]);
  const [venues, tours, stages, members, bookings, venueCities] = await Promise.all([
    queryAll<TourVenue>(
      database,
      `SELECT s.id,s.name,s.capacity,c.id AS city_id,c.name AS city_name,c.region_id,c.population,c.x_coordinate,c.y_coordinate FROM stadium s JOIN city c ON c.id=s.city_id ORDER BY s.id`,
    ),
    title.schemaReady
      ? queryAll<TourRow>(database, 'SELECT * FROM tour ORDER BY id')
      : Promise.resolve([]),
    queryAll<CupStage>(
      database,
      `SELECT se.id,${title.schemaReady ? 'st.fixture_kind' : "'battle'"} AS fixture_kind
      FROM stage_event se JOIN stage_template st ON st.id=se.stage_template_id ORDER BY se.id`,
    ),
    queryAll<CupMember>(
      database,
      `SELECT p.id AS participant_id,p.stage_event_id,m.trainer_id FROM tournament_participant p
      LEFT JOIN team_member m ON m.participant_id=p.id ORDER BY p.id,m.id`,
    ),
    title.schemaReady
      ? queryAll<{ tour_id: number; stadium_id: number; scheduled_on: string }>(
          database,
          'SELECT tour_id,stadium_id,scheduled_on FROM tour_stop WHERE scheduled_on IS NOT NULL ORDER BY tour_id,ordinal',
        )
      : Promise.resolve([]),
    queryAll<TourVenueCity>(
      database,
      `SELECT id,name,region_id,population,x_coordinate,y_coordinate FROM city c
      WHERE population>=? AND NOT EXISTS(SELECT 1 FROM stadium s WHERE s.city_id=c.id) ORDER BY id`,
      [MIN_TOUR_VENUE_CITY_POPULATION],
    ),
  ]);
  z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1),
      city_name: z.string().trim().min(1),
      region_id: z.number().int().positive(),
      capacity: z.number().int().nonnegative().nullable(),
    }),
  ).parse(venues);
  const target = tours.find((tour) => tour.id === tourId);
  const previous = target ? await readTourRecord(database, target, title) : null;
  const previousLinks: TourReignLink[] = title.reigns.flatMap((reign) => {
    const scope = title.scopes.find((scope) => scope.id === reign.scope_id)!;
    return (['acquisition', 'ending'] as const)
      .filter((role) => tourId !== null && reign[`${role}_tour_id`] === tourId)
      .map((role) => ({
        scope: { kind: scope.kind, region_id: scope.region_id },
        key: `reign-${reign.id}`,
        role,
      }));
  });
  return {
    title,
    venues,
    tours,
    stages,
    members,
    previous,
    previousLinks,
    bookings,
    venueCities,
    reignDraftsReady,
    pendingReigns,
    history,
    snapshot: titleDigest([
      title.snapshot,
      venues,
      tours,
      stages,
      members,
      previous,
      previousLinks,
      bookings,
      venueCities,
      pendingReigns,
      history,
    ]),
  };
}

export async function persistTourRecord(
  database: sqlite3.Database,
  draft: TourDraft,
): Promise<number> {
  const record = draft.record,
    tour = record.tour;
  const newVenueIds = new Map<string, number>();
  for (const venue of draft.new_venues ?? [])
    newVenueIds.set(
      venue.key,
      (
        await runStatement(
          database,
          'INSERT INTO stadium(name,type,capacity,city_id) VALUES (?,NULL,?,?)',
          [venue.name, venue.capacity, venue.city_id],
        )
      ).lastInsertId,
    );
  let scopeId: number | null = null;
  if (tour.contested_scope) {
    const existing = await queryOne<{ id: number }>(
      database,
      'SELECT id FROM title_scope WHERE kind=? AND region_id IS ?',
      [tour.contested_scope.kind, tour.contested_scope.region_id],
    );
    scopeId =
      existing?.id ??
      (
        await runStatement(database, 'INSERT INTO title_scope(kind,region_id) VALUES (?,?)', [
          tour.contested_scope.kind,
          tour.contested_scope.region_id,
        ])
      ).lastInsertId;
  }
  const { id, contested_scope, ...fields } = tour;
  const values = { ...fields, contested_scope_id: scopeId };
  const columns = Object.keys(values);
  const parameters = Object.values(values);
  const tourId =
    id ??
    (
      await runStatement(
        database,
        `INSERT INTO tour(${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        parameters,
      )
    ).lastInsertId;
  if (id !== null)
    await runStatement(
      database,
      `UPDATE tour SET ${columns.map((column) => `${column}=?`).join(',')} WHERE id=?`,
      [...parameters, id],
    );
  // Replace the reviewed child ledger; the tour id and external reign references remain stable.
  await runStatement(database, 'DELETE FROM tour_battle WHERE tour_id=?', [tourId]);
  await runStatement(database, 'DELETE FROM tour_stop WHERE tour_id=?', [tourId]);
  await runStatement(database, 'DELETE FROM tour_series WHERE tour_id=?', [tourId]);
  const seriesIds = new Map<number, number>(),
    stopIds = new Map<number, number>();
  for (const series of record.series)
    seriesIds.set(
      series.ordinal,
      (
        await runStatement(
          database,
          'INSERT INTO tour_series(tour_id,ordinal,wins_a,wins_b) VALUES (?,?,?,?)',
          [tourId, series.ordinal, series.wins_a, series.wins_b],
        )
      ).lastInsertId,
    );
  for (const stop of record.stops)
    stopIds.set(
      stop.ordinal,
      (
        await runStatement(
          database,
          'INSERT INTO tour_stop(tour_id,ordinal,stadium_id,scheduled_on,venue_name,city_name,capacity) VALUES (?,?,?,?,?,?,?)',
          [
            tourId,
            stop.ordinal,
            stop.stadium_id ?? newVenueIds.get(stop.venue_key!),
            stop.scheduled_on,
            stop.venue_name,
            stop.city_name,
            stop.capacity,
          ],
        )
      ).lastInsertId,
    );
  for (const battle of record.battles)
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
  return tourId;
}

export async function persistTourLinks(
  database: sqlite3.Database,
  tourId: number,
  links: readonly TourReignLink[],
  ids: ReadonlyMap<string, number>,
): Promise<void> {
  await runStatement(
    database,
    'UPDATE title_reign SET acquisition_tour_id=NULL WHERE acquisition_tour_id=?',
    [tourId],
  );
  await runStatement(
    database,
    'UPDATE title_reign SET ending_tour_id=NULL WHERE ending_tour_id=?',
    [tourId],
  );
  const state = await readTitleState(database);
  for (const link of links) {
    const scope = state.scopes.find((scope) => scopeKey(scope) === scopeKey(link.scope))!;
    const reignId =
      ids.get(`${scopeKey(link.scope)}:${link.key}`) ??
      state.reigns.find((reign) => reign.scope_id === scope.id && link.key === `reign-${reign.id}`)
        ?.id;
    const updated = await runStatement(
      database,
      `UPDATE title_reign SET ${link.role}_tour_id=? WHERE id=? AND scope_id=?`,
      [tourId, reignId, scope.id],
    );
    if (updated.changes !== 1) throw new Error('Reign link changed during application');
  }
}
