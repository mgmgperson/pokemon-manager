import { RequestError, parseOrReject } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateTourRecord } from '../../../generators/tours/tourResults';
import { generateTourPath } from '../../../generators/tours/tourPath';
import { rerollTourBattles } from '../../../generators/tours/tourBattleReroll';
import {
  appliedReviewFields,
  issueReviewReceipt,
  useReviewReceipt,
} from '../shared/review-receipt';
import { readTitleState } from '../title-history/title-history.repository';
import { availableTitleScopes, regionName } from '../title-history/title-history.lookup';
import { persistTitleDraft } from '../title-history/title-history.service';
import type { TitleKind } from '../title-history/title-history.types';
import {
  persistTourLinks,
  persistTourRecord,
  readTourState,
  type TourState,
} from './tour.repository';
import { persistTourReignDraft } from './tour-reign-draft.repository';
import { buildTourReview } from './tour.review';
import { prepareTourTitleChange } from './tour-title-change';
import type { TourContext, TourPathProposal, TourReview, TourRow } from './tour.types';
import {
  tourBriefSchema,
  tourDraftSchema,
  tourPathInputSchema,
  type TourDraft,
  type TourMetadata,
  type TourRecord,
} from './tour.validation';

export interface TourListFilters {
  page: number;
  pageSize: number;
  regionId?: number;
  purpose?: TourMetadata['purpose'];
  kind?: TitleKind;
  /** Only tours with a fight name. */
  named?: boolean;
  /** Only tours starting between these dates. */
  startsFrom?: string;
  startsTo?: string;
}

export type TourListRow = TourRow & {
  trainer_a_name: string;
  trainer_b_name: string;
  title_kind: TitleKind | null;
  title_region_name: string | null;
  /** Series won by each trainer. */
  series_a: number;
  series_b: number;
};

/** The editable draft of the saved tour, with its unfinished history when one is stored. */
function savedTourDraft(state: TourState, targetId: number | null): TourDraft | null {
  if (!state.previous) return null;
  const pending = state.pendingReigns.find((entry) => entry.tour_id === targetId);
  const { saveKey, snapshot: titleSnapshot } = state.title;
  return {
    version: 1,
    saveKey,
    snapshot: state.snapshot,
    record: state.previous,
    reigns: pending ? { ...pending.reigns, saveKey, snapshot: titleSnapshot } : null,
    reign_links: pending?.reign_links ?? state.previousLinks,
    ...(pending ? { reign_mode: 'unfinished' as const } : {}),
  };
}

function context(state: TourState, targetId: number | null): TourContext {
  const { title } = state;
  const participants = [state.previous?.tour.trainer_a_id, state.previous?.tour.trainer_b_id];
  return {
    saveKey: title.saveKey,
    snapshot: state.snapshot,
    titleSnapshot: title.snapshot,
    gameDate: title.gameDate,
    schemaReady: title.schemaReady,
    targetId,
    regions: title.regions,
    venues: state.venues,
    venueCities: state.venueCities,
    scopes: availableTitleScopes(title).map((scope) => ({
      ...scope,
      label: `${regionName(title, scope.region_id)} · ${scope.kind}`,
    })),
    trainerNames: Object.fromEntries(
      title.trainers
        .filter((trainer) => participants.includes(trainer.id))
        .map((trainer) => [trainer.id, trainer.name]),
    ),
    reignDraftsReady: state.reignDraftsReady,
    draft: savedTourDraft(state, targetId),
  };
}

function assertCurrent(state: TourState, saveKey: string, snapshot: string, action: string): void {
  if (saveKey !== state.title.saveKey || snapshot !== state.snapshot) {
    throw new RequestError(409, `Tour context changed; refresh before ${action}.`);
  }
}

/** Runs a generator, reporting its rule violations as a 400. */
function generate<T>(work: () => T, fallback: string): T {
  try {
    return work();
  } catch (error) {
    throw new RequestError(400, error instanceof Error ? error.message : fallback);
  }
}

function assertReviewClean(state: TourState, draft: TourDraft, prefix = ''): void {
  const first = buildTourReview(state, draft).issues.at(0);
  if (first) throw new RequestError(400, prefix + first.message);
}

export function getTourContext(
  selected: sqlite3.Database,
  id: number | null,
): Promise<TourContext> {
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, id);
    if (id !== null && !state.previous) throw new RequestError(404, 'Tour not found');
    return context(state, id);
  });
}

export function listTours(
  selected: sqlite3.Database,
  filters: TourListFilters,
): Promise<{ tours: TourListRow[]; total: number }> {
  return withSaveConnection(selected, false, async (database) => {
    if (!(await inspectTitleHistorySchema(database)).hasTitleHistory)
      return { tours: [], total: 0 };
    const conditions: [string, string | number | undefined][] = [
      ['t.host_region_id=?', filters.regionId],
      ['t.purpose=?', filters.purpose],
      [
        'EXISTS(SELECT 1 FROM title_scope ts WHERE ts.id=t.contested_scope_id AND ts.kind=?)',
        filters.kind,
      ],
      ['t.starts_on>=?', filters.startsFrom],
      ['t.starts_on<=?', filters.startsTo],
    ];
    const active = conditions.filter(([, value]) => value !== undefined);
    const filterSql = [...active.map(([sql]) => sql), ...(filters.named ? ["COALESCE(t.nickname,'')<>''"] : [])];
    const where = filterSql.length ? `WHERE ${filterSql.join(' AND ')}` : '';
    const parameters = active.map(([, value]) => value);
    const count = await queryOne<{ total: number }>(
      database,
      `SELECT COUNT(*) AS total FROM tour t ${where}`,
      parameters,
    );
    const tours = await queryAll<TourListRow>(
      database,
      `SELECT t.*, TRIM(COALESCE(a.fname,'')||' '||COALESCE(a.lname,'')) AS trainer_a_name,
        TRIM(COALESCE(b.fname,'')||' '||COALESCE(b.lname,'')) AS trainer_b_name,
        s.kind AS title_kind, r.name AS title_region_name,
        (SELECT COUNT(*) FROM tour_series x WHERE x.tour_id=t.id AND x.wins_a>x.wins_b) AS series_a,
        (SELECT COUNT(*) FROM tour_series x WHERE x.tour_id=t.id AND x.wins_b>x.wins_a) AS series_b FROM tour t
        JOIN trainer a ON a.id=t.trainer_a_id JOIN trainer b ON b.id=t.trainer_b_id
        LEFT JOIN title_scope s ON s.id=t.contested_scope_id LEFT JOIN region r ON r.id=s.region_id ${where}
        ORDER BY COALESCE(t.ends_on,t.starts_on) DESC,t.id DESC LIMIT ? OFFSET ?`,
      [...parameters, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { tours, total: count?.total ?? 0 };
  });
}

const proposalInputSchema = z.strictObject({
  saveKey: z.string(),
  snapshot: z.string(),
  tourId: z.number().int().positive().nullable(),
  brief: z.unknown(),
});

export function proposeTour(selected: sqlite3.Database, value: unknown): Promise<TourDraft> {
  const input = proposalInputSchema.safeParse(value);
  if (!input.success)
    throw new RequestError(400, 'Provide saveKey, snapshot, tourId and a tour brief');
  const { tourId } = input.data;
  const brief = parseOrReject(tourBriefSchema, input.data.brief);
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, tourId);
    assertCurrent(state, input.data.saveKey, input.data.snapshot, 'generating');
    const generated = generate(
      () => generateTourRecord(brief, state.venues, state.title.gameDate, seededRandom(brief.seed)),
      'Cannot generate this tour',
    );
    const record: TourRecord = { ...generated, tour: { ...generated.tour, id: tourId } };
    const previous = savedTourDraft(state, tourId);
    const draft: TourDraft = {
      version: 1,
      saveKey: state.title.saveKey,
      snapshot: state.snapshot,
      record,
      reigns: previous?.reigns ?? null,
      reign_links: previous?.reign_links ?? state.previousLinks,
      ...(previous?.reign_mode ? { reign_mode: previous.reign_mode } : {}),
      ...(brief.new_venues?.length ? { new_venues: brief.new_venues } : {}),
    };
    const { issues } = buildTourReview(state, draft);
    if (issues.length) throw new RequestError(400, issues.map((issue) => issue.message).join('; '));
    return draft;
  });
}

export function proposeTourPath(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourPathProposal> {
  const input = tourPathInputSchema.parse(value);
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, input.tourId);
    assertCurrent(state, input.saveKey, input.snapshot, 'proposing a route');
    const region = state.title.regions.find((entry) => entry.id === input.region_id);
    if (!region) throw new RequestError(400, 'Unknown host region');
    const alola = region.name.toLowerCase() === 'alola';
    return generate(
      () =>
        generateTourPath(
          state.venues,
          state.venueCities,
          { ...input, alola },
          seededRandom(input.seed),
        ),
      'Cannot propose a tour route',
    );
  });
}

export function reviewTour(selected: sqlite3.Database, value: unknown): Promise<TourReview> {
  const draft = parseOrReject(tourDraftSchema, value);
  return withSaveConnection(selected, false, async (database) => {
    const review = buildTourReview(await readTourState(database, draft.record.tour.id), draft);
    const receipt = issueReviewReceipt('tour', draft);
    return { ...review, ...receipt, token: review.canApply ? receipt.token : null };
  });
}

const titleChangeInputSchema = z.strictObject({
  draft: z.unknown(),
  championRegionId: z.number().int().positive().nullable().optional(),
  championSwap: z.boolean().optional(),
});

export function proposeTourTitleChange(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourDraft> {
  const input = titleChangeInputSchema.parse(value);
  const draft = parseOrReject(tourDraftSchema, input.draft);
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    assertReviewClean(state, { ...draft, reigns: null, reign_links: [], reign_mode: undefined });
    return prepareTourTitleChange(state, draft, input.championRegionId, input.championSwap);
  });
}

const rerollInputSchema = z.strictObject({
  draft: z.unknown(),
  seed: z.string().min(1).max(200),
  locked: z.array(z.string().regex(/^[1-3]:[1-9]$/)).max(27),
  scores: z.boolean(),
});

export function proposeTourBattleReroll(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourDraft> {
  const input = rerollInputSchema.parse(value);
  const draft = parseOrReject(tourDraftSchema, input.draft);
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    assertReviewClean(state, draft, 'Resolve the current proposal before rerolling: ');
    const record = generate(
      () => rerollTourBattles(draft.record, input.locked, input.scores, seededRandom(input.seed)),
      'Cannot reroll battle details',
    );
    const proposal = { ...draft, record };
    assertReviewClean(state, proposal);
    return proposal;
  });
}

export function importTour(selected: sqlite3.Database, value: unknown): Promise<TourDraft> {
  const draft = parseOrReject(tourDraftSchema, value);
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    if (draft.saveKey !== state.title.saveKey)
      throw new RequestError(409, 'This tour draft belongs to a different save');
    return draft;
  });
}

const applyInputSchema = z.strictObject({
  ...appliedReviewFields,
  confirmNewVenues: z.boolean().optional(),
});

export async function applyTour(
  selected: sqlite3.Database,
  value: unknown,
): Promise<{ tourId: number }> {
  const input = applyInputSchema.safeParse(value);
  if (!input.success) {
    throw new RequestError(
      400,
      'Apply requires an exact reviewed draft, signed receipt and confirm=true',
    );
  }
  const draft = parseOrReject(tourDraftSchema, input.data.draft);
  if (draft.new_venues?.length && input.data.confirmNewVenues !== true) {
    throw new RequestError(400, 'Explicitly confirm creation of the reviewed new stadiums.');
  }
  return useReviewReceipt('tour', draft, input.data, () =>
    withSaveConnection(selected, true, async (database) => {
      const state = await readTourState(database, draft.record.tour.id);
      const review = buildTourReview(state, draft);
      if (!review.canApply) {
        throw new RequestError(
          409,
          review.issues[0]?.message ?? 'Upgrade this save before applying tours.',
        );
      }
      const tourId = await persistTourRecord(database, draft);
      const reignIds = review.titleReview
        ? await persistTitleDraft(database, await readTitleState(database), review.titleReview)
        : new Map<string, number>();
      if (draft.reign_mode !== 'unfinished')
        await persistTourLinks(database, tourId, draft.reign_links, reignIds);
      if (state.reignDraftsReady) await persistTourReignDraft(database, tourId, draft);
      return { tourId };
    }),
  );
}
