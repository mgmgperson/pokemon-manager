import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sqlite3 from 'sqlite3';
import { z } from 'zod';
import { closeDatabase, openDatabase } from '../../../infrastructure/database/sqlite';
import { ensureDailyBackup } from '../../../infrastructure/database/dailyBackup';
import { RequestError } from '../../../infrastructure/http/request-error';
import { saveFilePath, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { findTrainer, regionName } from '../title-history/title-history.lookup';
import type { TitleScopeKey, TitleState } from '../title-history/title-history.types';
import {
  positiveIdSchema,
  scopeKey,
  titleScopeKeySchema,
  type ReignDraft,
} from '../title-history/title-history.validation';
import { reignYears } from '../title-history/title-history.years';
import { planBatchTours, type SeasonPlan } from './season-tour-plan';
import { makeWorkingCopy, readPeople, runImport, sourceKey, type RunResult } from './season-tour-run';
import { seatSuggestions, validChallengers, type BatchChoice } from './tour-batch-suggestions';
import { readParticipation } from './tour-matchups';
import { readTourState, type TourState } from './tour.repository';
import { droppedInto, movedUp, titleAbove } from './tour-seat-moves';
import { sourceRows } from './tour-title-change';

// The tour batch screen: a year of one region's title tours, generated and saved together.

const id = positiveIdSchema;
const year = z.number().int().min(1900).max(2200);
const outlineInput = z.strictObject({ year, region_id: id.nullable() });
const entrySchema = z.strictObject({
  scope: titleScopeKeySchema,
  holder_id: id,
  challenger_id: id,
  winner_id: id,
  month: z.number().int().min(1).max(12),
  host_region_id: id,
  relative_strength: z.enum(['even', 'slight', 'clear', 'overwhelming']),
  favored_trainer_id: id.nullable(),
  champion_swap: z.boolean().optional(),
});
const MAX_BATCH = 40;
const SEAT_CHALLENGERS = 12;
const proposalInput = z.strictObject({ year, entries: z.array(entrySchema).min(1).max(MAX_BATCH) });
const applyInput = proposalInput.extend({
  digests: z.array(z.string().length(64)).max(MAX_BATCH),
  confirm: z.literal(true),
});
type BatchInput = z.infer<typeof proposalInput>;

export interface BatchPerson {
  id: number;
  name: string;
}
export interface BatchSeat {
  scope: TitleScopeKey;
  label: string;
  /** Everyone holding this seat at some point in the year. */
  holders: BatchPerson[];
  /** Suggested challengers, best first. */
  challengers: BatchChoice[];
}
/** A reign won this year: its challenger won a tour, against one of `outgoing`. */
export interface BatchGuaranteed {
  scope: TitleScopeKey;
  label: string;
  challenger: BatchPerson;
  outgoing: BatchPerson[];
}
export interface BatchSavedTour {
  id: number;
  starts_on: string;
  label: string;
  holder: string;
  challenger: string;
  winner: string;
}
export interface TourBatchOutline {
  year: number;
  seats: BatchSeat[];
  /** Every trainer who could plausibly challenge that year, best first. */
  valid: BatchChoice[];
  guaranteed: BatchGuaranteed[];
  saved: BatchSavedTour[];
}
export interface BatchProposalTour {
  index: number;
  starts_on: string;
  ends_on: string | null;
  host: string;
  stops: string[];
  series: string;
  winner: string;
  digest: string;
  notes: string[];
}
export interface TourBatchProposal {
  tours: BatchProposalTour[];
  failed: { index: number; reason: string }[];
}
export interface TourBatchResult {
  saved: number;
  failed: { index: number; reason: string }[];
  /** New backup, or null when today's was already made. */
  backup: string | null;
}

export const yearsOf = (row: ReignDraft): { start?: number; end?: number } => {
  const years = reignYears(row);
  return { start: years.starts_year ?? undefined, end: years.ends_year ?? undefined };
};
export const heldDuring = (row: ReignDraft, at: number): boolean => {
  const { start, end } = yearsOf(row);
  return start !== undefined && start <= at && (end === undefined || end >= at);
};

export function batchScopes(title: TitleState, regionId: number | null): TitleScopeKey[] {
  if (regionId === null) return [{ kind: 'grand_champion', region_id: null }];
  if (!title.regions.some((region) => region.id === regionId)) {
    throw new RequestError(400, 'Unknown region.');
  }
  return [
    { kind: 'elite_four', region_id: regionId },
    { kind: 'champion', region_id: regionId },
  ];
}

const KIND_LABELS: Record<TitleScopeKey['kind'], string> = {
  elite_four: 'E4',
  champion: 'Champion',
  grand_champion: 'Grand Champion',
};
export const scopeLabel = (title: TitleState, scope: TitleScopeKey): string =>
  scope.region_id === null
    ? KIND_LABELS[scope.kind]
    : `${regionName(title, scope.region_id)} ${KIND_LABELS[scope.kind]}`;

export function person(title: TitleState, trainerId: number): BatchPerson {
  return { id: trainerId, name: findTrainer(title, trainerId)?.name ?? `#${String(trainerId)}` };
}

function uniquePeople(title: TitleState, ids: readonly (number | null)[]): BatchPerson[] {
  return [...new Set(ids.filter((entry) => entry !== null))].map((entry) => person(title, entry));
}

export function savedInYear(
  state: TourState,
  scopes: readonly TitleScopeKey[],
  at: number,
  regionId: number | null,
): TourState['tours'] {
  const keys = new Set(scopes.map(scopeKey));
  return state.tours.filter((tour) => {
    if (!tour.starts_on.startsWith(`${String(at)}-`)) return false;
    const scope = state.title.scopes.find((entry) => entry.id === tour.contested_scope_id);
    return scope ? keys.has(scopeKey(scope)) : regionId !== null && tour.host_region_id === regionId;
  });
}

export function rowsAbove(state: TourState, scope: TitleScopeKey): ReignDraft[] {
  const above = titleAbove(scope);
  return above ? sourceRows(state, above) : [];
}

/**
 * Reigns won this year that no saved tour explains. The scope's first year is its founding, and a
 * seat taken by losing the title above had no tour of its own.
 */
export function guaranteedTours(state: TourState, scope: TitleScopeKey, at: number): BatchGuaranteed[] {
  const { title } = state;
  const rows = sourceRows(state, scope).filter((row) => row.trainer_id !== null);
  const above = rowsAbove(state, scope);
  const founding = Math.min(...rows.map((row) => yearsOf(row).start ?? Infinity));
  const savedWins = new Set(
    savedInYear(state, [scope], at, null)
      .filter((tour) => tour.winner_id === tour.trainer_b_id)
      .map((tour) => tour.trainer_b_id),
  );
  const won = rows
    .filter((row) => yearsOf(row).start === at && at !== founding && !savedWins.has(row.trainer_id ?? 0))
    .filter((row) => !droppedInto(row, rows, above, at));
  return won.map((row) => {
    const challengerId = row.trainer_id ?? 0;
    const others = rows.filter((other) => other.trainer_id !== challengerId);
    const ending = others.filter((other) => yearsOf(other).end === at);
    const beaten = ending.filter((other) => !movedUp(other, above, at));
    const held = others.filter((other) => heldDuring(other, at));
    // Too few beaten holders to go round: offer everyone who left, promoted ones included.
    const left = beaten.length >= won.length ? beaten : ending;
    const outgoing = left.length ? left : held;
    return {
      scope,
      label: scopeLabel(title, scope),
      challenger: person(title, challengerId),
      outgoing: uniquePeople(
        title,
        outgoing.map((other) => other.trainer_id),
      ),
    };
  });
}

export function getTourBatchOutline(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourBatchOutline> {
  const input = outlineInput.safeParse(value);
  if (!input.success) throw new RequestError(400, 'Provide a year and a region (null for Grand)');
  const { year: at, region_id: regionId } = input.data;
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, null);
    const { title } = state;
    const scopes = batchScopes(title, regionId);
    const participation = await readParticipation(database, title.gameDate);
    const name = (trainerId: number): string => person(title, trainerId).name;
    return {
      year: at,
      seats: scopes.map((scope) => ({
        scope,
        label: scopeLabel(title, scope),
        holders: uniquePeople(
          title,
          sourceRows(state, scope)
            .filter((row) => heldDuring(row, at))
            .map((row) => row.trainer_id),
        ),
        challengers: seatSuggestions(state, scope, at, participation).slice(0, SEAT_CHALLENGERS),
      })),
      valid: validChallengers(state, at, participation),
      guaranteed: scopes.flatMap((scope) => guaranteedTours(state, scope, at)),
      saved: savedInYear(state, scopes, at, regionId).map((tour) => {
        const scope = title.scopes.find((entry) => entry.id === tour.contested_scope_id);
        return {
          id: tour.id,
          starts_on: tour.starts_on,
          label: scope ? scopeLabel(title, scope) : 'Friendly',
          holder: name(tour.trainer_a_id),
          challenger: name(tour.trainer_b_id),
          winner: name(tour.winner_id ?? tour.trainer_a_id),
        };
      }),
    };
  });
}

function parseBatch<T extends BatchInput>(schema: z.ZodType<T>, value: unknown): T {
  const input = schema.safeParse(value);
  if (!input.success) throw new RequestError(400, 'Provide a year and the batch tours');
  for (const entry of input.data.entries) {
    const pair = [entry.holder_id, entry.challenger_id];
    if (entry.holder_id === entry.challenger_id || !pair.includes(entry.winner_id)) {
      throw new RequestError(400, 'Each tour needs two different trainers and a winner from them');
    }
    if (entry.favored_trainer_id !== null && !pair.includes(entry.favored_trainer_id)) {
      throw new RequestError(400, 'The favoured trainer must take part in the tour');
    }
  }
  return input.data;
}

async function planInput(database: sqlite3.Database, input: BatchInput): Promise<SeasonPlan> {
  const state = await readTourState(database, null);
  const people = await readPeople(database);
  return planBatchTours(
    state,
    people,
    input.entries.map((entry) => ({
      year: input.year,
      month: entry.month,
      scope: entry.scope,
      holderId: entry.holder_id,
      challengerId: entry.challenger_id,
      winnerId: entry.winner_id,
      hostRegionId: entry.host_region_id,
      strength: entry.relative_strength,
      favoredId: entry.favored_trainer_id,
      championSwap: entry.champion_swap,
    })),
  );
}

const entryIndex = (line: number): number => line - 1;

function failures(plan: SeasonPlan, result: RunResult | null): TourBatchProposal['failed'] {
  return [
    ...plan.skipped.map((skip) => ({ index: entryIndex(skip.source.line), reason: skip.reason })),
    ...(result?.failed ?? []).map((fail) => ({ index: entryIndex(fail.planned.source.line), reason: fail.reason })),
  ];
}

async function savePath(selected: sqlite3.Database): Promise<string> {
  const path = await saveFilePath(selected);
  if (!path) throw new RequestError(400, 'The selected save has no file to copy.');
  return path;
}

/** Generates the batch on a disposable copy of the save; nothing in the save changes. */
export async function proposeTourBatch(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourBatchProposal> {
  const input = parseBatch(proposalInput, value);
  const folder = await mkdtemp(join(tmpdir(), 'tour-batch-'));
  try {
    const copyPath = await makeWorkingCopy(selected, await savePath(selected), folder);
    const copy = await openDatabase(copyPath, sqlite3.OPEN_READWRITE);
    try {
      const plan = await planInput(copy, input);
      const result = await runImport(copy, plan.planned, null);
      const state = await readTourState(copy, null);
      const name = (trainerId: number): string => person(state.title, trainerId).name;
      return {
        tours: result.imported.map(({ planned, tour }) => {
          const { record } = tour.draft;
          return {
            index: entryIndex(planned.source.line),
            starts_on: record.tour.starts_on,
            ends_on: record.tour.ends_on,
            host: regionName(state.title, planned.hostRegionId),
            stops: record.stops.map((stop) => stop.venue_name),
            series: record.series.map((score) => `${String(score.wins_a)}-${String(score.wins_b)}`).join(' '),
            winner: name(planned.winnerId),
            digest: tour.digest,
            notes: planned.notes,
          };
        }),
        failed: failures(plan, result),
      };
    } finally {
      await closeDatabase(copy);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Saves the batch in order, stopping where it differs from the proposal; the day's first backs up the save. */
export async function applyTourBatch(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourBatchResult> {
  const input = parseBatch(applyInput, value);
  if (input.digests.length !== input.entries.length) {
    throw new RequestError(400, 'Generate the batch again before saving it');
  }
  const backup = await ensureDailyBackup(selected, await savePath(selected), 'before-tour-batch');
  const plan = await planInput(selected, input);
  if (plan.skipped.length) return { saved: 0, failed: failures(plan, null), backup };
  const expected = new Map(
    plan.planned.map((planned) => [sourceKey(planned.source), input.digests[entryIndex(planned.source.line)]]),
  );
  const result = await runImport(selected, plan.planned, expected);
  return { saved: result.imported.length, failed: failures(plan, result), backup };
}
