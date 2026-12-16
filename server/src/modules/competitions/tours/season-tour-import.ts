import type sqlite3 from 'sqlite3';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateTourBattleScores } from '../../../generators/tours/tourBattleScores';
import { shuffleInPlace } from '../../../generators/tours/tourRandom';
import { contentDigest, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { RequestError } from '../../../infrastructure/http/request-error';
import { regionName } from '../title-history/title-history.lookup';
import { scopeKey, type ScopeDraft } from '../title-history/title-history.validation';
import type { TourDayResult } from './season-events';
import type { PlannedTour } from './season-tour-plan';
import { readTourState } from './tour.repository';
import {
  applyTour,
  getTourContext,
  proposeTour,
  proposeTourPath,
  proposeTourTitleChange,
  reviewTour,
} from './tour.service';
import { sourceRows } from './tour-title-change';
import type { TourContext } from './tour.types';
import type { TourBattleDraft, TourBrief, TourDraft, TourStopDraft } from './tour.validation';

/** Seeds that hit a date or booking clash are retried with the next attempt number. */
const MAX_ATTEMPTS = 5;

export interface ImportedTour {
  draft: TourDraft;
  /** Stable across saves: excludes save keys, snapshots and random reign keys. */
  digest: string;
  attempt: number;
}

const seedFor = (planned: PlannedTour, attempt: number): string =>
  `season:${planned.source.file}:${String(planned.source.line)}:${String(attempt)}`;

const dayAfter = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Days a numbered part of a month ("April I") may start after the 1st, leaving room for the rest. */
const EARLY_START_DAYS = 3;

/**
 * A start pinned after either trainer's previous tour when that tour reaches into this month;
 * a numbered part of a month starts early so the later parts still fit.
 */
function pinnedStart(planned: PlannedTour, notBefore: string | undefined): string | null {
  const monthStart = `${String(planned.source.year)}-${String(planned.source.month).padStart(2, '0')}-01`;
  if (notBefore !== undefined && notBefore >= monthStart) return dayAfter(notBefore);
  if (planned.source.part === null) return null;
  const random = seededRandom(`early-start:${planned.source.file}:${String(planned.source.line)}`);
  const offset = Math.floor(random() * EARLY_START_DAYS) * 86_400_000;
  return new Date(Date.parse(`${monthStart}T00:00:00Z`) + offset).toISOString().slice(0, 10);
}

function brief(
  planned: PlannedTour,
  route: TourBrief['route'],
  seed: string,
  startsOn: string | null,
): TourBrief {
  return {
    trainer_a_id: planned.holderId,
    trainer_b_id: planned.challengerId,
    host_region_id: planned.hostRegionId,
    purpose: planned.scope ? 'title' : 'friendly',
    contested_scope: planned.scope,
    winner_id: planned.winnerId,
    relative_strength: planned.strength,
    favored_trainer_id: planned.favoredId,
    parent_stage_event_id: null,
    participant_a_id: null,
    participant_b_id: null,
    round: null,
    group_label: null,
    nickname: planned.source.nickname,
    source_ref: `${planned.source.file}:${String(planned.source.line)} | ${planned.source.text}`,
    notes: null,
    year: planned.source.year,
    month: planned.source.month,
    starts_on: startsOn,
    venue_ids: [],
    locked_series: planned.source.series.map((entry, index) => ({ ordinal: index + 1, ...entry })),
    generate_scores: true,
    seed,
    route,
  };
}

/**
 * Attaches the planned existing reign rows (refreshed from the save, which earlier tours in the
 * run may have changed) so the title change extends them instead of creating duplicates.
 */
async function withTitleChange(
  selected: sqlite3.Database,
  context: TourContext,
  planned: PlannedTour,
  draft: TourDraft,
): Promise<TourDraft> {
  const endsOn = draft.record.tour.ends_on;
  if (!planned.scope || planned.winnerId !== planned.challengerId || !endsOn) return draft;
  const state = await withSaveConnection(selected, false, (database) =>
    readTourState(database, null),
  );
  const scopes = new Map<string, ScopeDraft>();
  for (const { scope, row: planRow, role } of planned.attachments) {
    const current = sourceRows(state, scope).find((entry) => entry.key === planRow.key) ?? planRow;
    const row =
      role === 'acquisition'
        ? { ...current, starts_on: endsOn, starts_year: Number(endsOn.slice(0, 4)) }
        : current;
    const key = scopeKey(scope);
    const target = scopes.get(key) ?? {
      ...scope,
      region_name: regionName(state.title, scope.region_id),
      adopt: false,
      reigns: [],
    };
    target.reigns.push(row);
    scopes.set(key, target);
  }
  const reigns = { version: 1 as const, saveKey: context.saveKey, snapshot: context.titleSnapshot };
  const attached: TourDraft = { ...draft, reigns: { ...reigns, scopes: [...scopes.values()] } };
  return proposeTourTitleChange(selected, {
    draft: attached,
    championRegionId: planned.championRegionId,
    championSwap: planned.championSwap,
  });
}

/** The draft without save identity or random keys, so a copy and the real save compare equal. */
export function draftDigest(draft: TourDraft): string {
  const keys = new Map<string, number>();
  const keyIndex = (key: string): number => {
    if (!keys.has(key)) keys.set(key, keys.size);
    return keys.get(key) ?? 0;
  };
  const scopes = (draft.reigns?.scopes ?? []).map((scope) => ({
    scope: scopeKey(scope),
    reigns: scope.reigns.map(({ key, ...reign }) => ({ ...reign, key: keyIndex(key) })),
  }));
  const links = draft.reign_links.map((link) => ({ ...link, key: keyIndex(link.key) }));
  return contentDigest([draft.record, scopes, links, draft.reign_mode ?? null]);
}

const plainName = (name: string): string => name.replace(/[‘’]/g, "'").trim().toLowerCase();

/** The author's stadium for each playing day, matched by name and, if needed, city. */
function recordedRoute(context: TourContext, days: readonly TourDayResult[]): TourStopDraft[] {
  return days.map((day, index) => {
    const named = context.venues.filter((venue) => plainName(venue.name) === plainName(day.venue));
    const matches =
      named.length > 1 ? named.filter((venue) => plainName(venue.city_name) === plainName(day.city)) : named;
    if (matches.length !== 1) {
      throw new RequestError(400, `${String(matches.length)} stadiums match "${day.venue}" (${day.city})`);
    }
    const [venue] = matches;
    return {
      ordinal: index + 1,
      stadium_id: venue.id,
      scheduled_on: null,
      venue_name: venue.name,
      city_name: venue.city_name,
      capacity: venue.capacity,
    };
  });
}

/**
 * Places the battles on the recorded days (a day may hold one battle, e.g. a suspended match) and
 * gives each day its recorded winners. A split day's order is unknown, so it is seeded, except
 * that a series' last battle goes to the series winner.
 */
function withRecordedDays(draft: TourDraft, days: readonly TourDayResult[], seed: string): TourDraft {
  const { record } = draft;
  const { trainer_a_id: a, trainer_b_id: b } = record.tour;
  const random = seededRandom(`days:${seed}`);
  const ordered = [...record.battles].sort((x, y) => x.series_ordinal - y.series_ordinal || x.ordinal - y.ordinal);
  if (ordered.length !== days.reduce((total, day) => total + day.wins_a + day.wins_b, 0)) {
    throw new RequestError(400, 'The recorded days and the series scores have different battle counts');
  }
  let next = 0;
  const battles: TourBattleDraft[] = days.flatMap((day, index) => {
    const played = ordered.slice(next, next + day.wins_a + day.wins_b);
    next += played.length;
    if (played.some((battle) => battle.series_ordinal !== played[0].series_ordinal)) {
      throw new RequestError(400, `Recorded day ${String(index + 1)} spans two series`);
    }
    const winners = shuffleInPlace([...Array<number>(day.wins_a).fill(a), ...Array<number>(day.wins_b).fill(b)], random);
    const last = played.at(-1);
    const series = record.series.find((score) => score.ordinal === last?.series_ordinal);
    if (last && series && last.ordinal === series.wins_a + series.wins_b) {
      const seriesWinner = series.wins_a > series.wins_b ? a : b;
      if (winners.at(-1) !== seriesWinner) winners.reverse();
    }
    return played.map((battle, slot) => ({
      ...battle,
      stop_ordinal: index + 1,
      daily_slot: slot === 0 ? (1 as const) : (2 as const),
      winner_id: winners[slot],
      ...generateTourBattleScores(record.tour, winners[slot], random),
      source: 'authored' as const,
    }));
  });
  return { ...draft, record: { ...record, battles } };
}

async function proposeAttempt(
  selected: sqlite3.Database,
  planned: PlannedTour,
  attempt: number,
  startsOn: string | null,
): Promise<TourDraft> {
  const context = await getTourContext(selected, null);
  const seed = seedFor(planned, attempt);
  const { days } = planned.source;
  const route = days
    ? recordedRoute(context, days)
    : (
        await proposeTourPath(selected, {
          saveKey: context.saveKey,
          snapshot: context.snapshot,
          tourId: null,
          region_id: planned.hostRegionId,
          seed,
          locks: [],
          new_venues: [],
        })
      ).stops;
  const proposed = await proposeTour(selected, {
    saveKey: context.saveKey,
    snapshot: context.snapshot,
    tourId: null,
    brief: brief(planned, route, seed, startsOn),
  });
  const draft = days && planned.source.dayResults ? withRecordedDays(proposed, days, seed) : proposed;
  return withTitleChange(selected, context, planned, draft);
}

/**
 * Generates one planned tour through the tour services and, with `apply`, saves it.
 * `expected` stops the import when the result differs from the reviewed plan.
 */
export async function importPlannedTour(
  selected: sqlite3.Database,
  planned: PlannedTour,
  options: { apply: boolean; expected?: string; notBefore?: string },
): Promise<ImportedTour> {
  let lastError = 'No attempt ran';
  const startsOn = pinnedStart(planned, options.notBefore);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const draft = await proposeAttempt(selected, planned, attempt, startsOn);
      const review = await reviewTour(selected, draft);
      if (!review.canApply || !review.token) {
        lastError = review.issues[0]?.message ?? 'Review did not allow applying';
        continue;
      }
      const digest = draftDigest(draft);
      if (options.expected !== undefined && options.expected !== digest) {
        throw new Error('Differs from the reviewed plan; propose again before applying');
      }
      if (options.apply) {
        await applyTour(selected, { draft, nonce: review.nonce, token: review.token, confirm: true });
      }
      return { draft, digest, attempt };
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      lastError = error.message;
    }
  }
  throw new Error(`Could not generate after ${String(MAX_ATTEMPTS)} attempts: ${lastError}`);
}
