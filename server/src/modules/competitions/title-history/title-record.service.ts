import type sqlite3 from 'sqlite3';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { RequestError } from '../../../infrastructure/http/request-error';
import { sourceRows } from '../tours/tour-title-change';
import type { TourSeriesRow } from '../tours/tour.types';
import { readSavedTitleDraft, type SavedTitleDraft } from './title-history.drafts';
import { availableTitleScopes, findTrainer, regionName } from './title-history.lookup';
import { readTitleState } from './title-history.repository';
import type { TitleKind, TitleScopeKey, TitleState } from './title-history.types';
import { isTitleDate, scopeKey, type ReignDraft } from './title-history.validation';
import { reignYears } from './title-history.years';

// Read-only views of saved titles and tours for the trainer and region pages.

export interface TitleReignSummary extends TitleScopeKey {
  key: string;
  region_name: string;
  trainer_id: number | null;
  trainer_name: string;
  /** Exact dates, or null when the history only gives the year. */
  starts_on: string | null;
  ends_on: string | null;
  starts_year: number | null;
  ends_year: number | null;
  current: boolean;
  /** Title tours won as holder during the reign; null when its dates are not exact. */
  defences: number | null;
}

export interface TrainerTourSummary {
  id: number;
  starts_on: string;
  ends_on: string;
  opponent_id: number;
  opponent_name: string;
  host_region_name: string;
  title: { kind: TitleKind; region_name: string } | null;
  defending: boolean;
  won: boolean;
  /** Battles won and lost in each series, the trainer's first. */
  series: [number, number][];
  nickname: string | null;
}

export interface TrainerTitleRecord {
  gameDate: string;
  wins: number;
  losses: number;
  reigns: TitleReignSummary[];
  tours: TrainerTourSummary[];
}

export interface RegionTitleRecord {
  gameDate: string;
  reigns: TitleReignSummary[];
}

interface CompletedTour {
  id: number;
  trainer_a_id: number;
  trainer_b_id: number;
  host_region_id: number;
  contested_scope_id: number | null;
  starts_on: string;
  ends_on: string;
  winner_id: number;
  nickname: string | null;
}

interface SavedTitles {
  title: TitleState;
  history: SavedTitleDraft | null;
}

async function readTitles(database: sqlite3.Database): Promise<SavedTitles> {
  const title = await readTitleState(database);
  return { title, history: await readSavedTitleDraft(database, title.saveKey) };
}

function readTours(database: sqlite3.Database, title: TitleState, trainerId?: number): Promise<CompletedTour[]> {
  if (!title.schemaReady) return Promise.resolve([]);
  const participant = trainerId === undefined ? '' : 'AND ? IN (trainer_a_id,trainer_b_id)';
  return queryAll<CompletedTour>(
    database,
    `SELECT id,trainer_a_id,trainer_b_id,host_region_id,contested_scope_id,starts_on,ends_on,winner_id,nickname
      FROM tour WHERE status='completed' ${participant} ORDER BY starts_on DESC,id DESC`,
    trainerId === undefined ? [] : [trainerId],
  );
}

const exactDate = (value: string | null): string | null => (value !== null && isTitleDate(value) ? value : null);

function defencesIn(
  { title }: SavedTitles,
  scope: TitleScopeKey,
  row: ReignDraft,
  tours: readonly CompletedTour[],
): number | null {
  const start = exactDate(row.starts_on);
  const end = exactDate(row.ends_on);
  if (start === null || (end === null && row.ends_on !== null)) return null;
  const saved = title.scopes.find((entry) => scopeKey(entry) === scopeKey(scope));
  if (!saved) return 0;
  return tours.filter(
    (tour) =>
      tour.contested_scope_id === saved.id &&
      tour.trainer_a_id === row.trainer_id &&
      tour.winner_id === row.trainer_id &&
      tour.starts_on >= start &&
      (end === null || tour.ends_on <= end),
  ).length;
}

const reignStart = (reign: TitleReignSummary): string => reign.starts_on ?? String(reign.starts_year ?? '');

/** The scopes' reigns, newest first. */
function reignsIn(
  titles: SavedTitles,
  scopes: readonly TitleScopeKey[],
  tours: readonly CompletedTour[],
  trainerId?: number,
): TitleReignSummary[] {
  return scopes
    .flatMap((scope) =>
      sourceRows(titles, scope)
        .filter((row) => trainerId === undefined || row.trainer_id === trainerId)
        .map((row): TitleReignSummary => {
          const years = reignYears(row);
          const [startsOn, endsOn] = [exactDate(row.starts_on), exactDate(row.ends_on)];
          return {
            kind: scope.kind,
            region_id: scope.region_id,
            key: row.key,
            region_name: regionName(titles.title, scope.region_id),
            trainer_id: row.trainer_id,
            trainer_name: findTrainer(titles.title, row.trainer_id)?.name ?? row.trainer_name,
            starts_on: startsOn,
            ends_on: endsOn,
            starts_year: startsOn ? Number(startsOn.slice(0, 4)) : (years.starts_year ?? null),
            ends_year: endsOn ? Number(endsOn.slice(0, 4)) : (years.ends_year ?? null),
            current: row.ends_on === null,
            defences: defencesIn(titles, scope, row, tours),
          };
        }),
    )
    .sort((a, b) => reignStart(b).localeCompare(reignStart(a)));
}

function tourSummary(
  title: TitleState,
  trainerId: number,
  tour: CompletedTour,
  series: readonly TourSeriesRow[],
): TrainerTourSummary {
  const first = tour.trainer_a_id === trainerId;
  const opponentId = first ? tour.trainer_b_id : tour.trainer_a_id;
  const scope = title.scopes.find((entry) => entry.id === tour.contested_scope_id);
  return {
    id: tour.id,
    starts_on: tour.starts_on,
    ends_on: tour.ends_on,
    opponent_id: opponentId,
    opponent_name: findTrainer(title, opponentId)?.name ?? `#${String(opponentId)}`,
    host_region_name: regionName(title, tour.host_region_id),
    title: scope ? { kind: scope.kind, region_name: regionName(title, scope.region_id) } : null,
    defending: scope !== undefined && first,
    won: tour.winner_id === trainerId,
    series: series
      .filter((entry) => entry.tour_id === tour.id)
      .map(({ wins_a, wins_b }) => (first ? [wins_a, wins_b] : [wins_b, wins_a])),
    nickname: tour.nickname,
  };
}

/** A trainer's tour record, title reigns and tours, newest first. */
export function getTrainerTitleRecord(selected: sqlite3.Database, trainerId: number): Promise<TrainerTitleRecord> {
  return withSaveConnection(selected, false, async (database) => {
    const titles = await readTitles(database);
    const { title } = titles;
    if (!findTrainer(title, trainerId)) throw new RequestError(404, 'Trainer not found');
    const tours = await readTours(database, title, trainerId);
    const series = tours.length
      ? await queryAll<TourSeriesRow>(
          database,
          `SELECT s.* FROM tour_series s JOIN tour t ON t.id=s.tour_id
            WHERE ? IN (t.trainer_a_id,t.trainer_b_id) ORDER BY s.tour_id,s.ordinal`,
          [trainerId],
        )
      : [];
    const wins = tours.filter((tour) => tour.winner_id === trainerId).length;
    return {
      gameDate: title.gameDate,
      wins,
      losses: tours.length - wins,
      reigns: reignsIn(titles, availableTitleScopes(title), tours, trainerId),
      tours: tours.map((tour) => tourSummary(title, trainerId, tour, series)),
    };
  });
}

/** Every Champion and Elite Four reign of a region, newest first. */
export function getRegionTitleRecord(selected: sqlite3.Database, regionId: number): Promise<RegionTitleRecord> {
  return withSaveConnection(selected, false, async (database) => {
    const titles = await readTitles(database);
    const { title } = titles;
    if (!title.regions.some((region) => region.id === regionId)) throw new RequestError(404, 'Region not found');
    const scopes = availableTitleScopes(title).filter((scope) => scope.region_id === regionId);
    return { gameDate: title.gameDate, reigns: reignsIn(titles, scopes, await readTours(database, title)) };
  });
}
