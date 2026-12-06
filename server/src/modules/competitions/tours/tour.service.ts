import sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll, queryOne } from '../../../infrastructure/database/sqlite';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { generateTourRecord } from '../../../generators/tours/tourResults';
import { generateTourPath } from '../../../generators/tours/tourPath';
import { rerollTourBattles } from '../../../generators/tours/tourBattleReroll';
import { readTitleState } from '../title-history/title-history.repository';
import {
  availableTitleScopes,
  persistTitleDraft,
  withTitleConnection,
} from '../title-history/title-history.service';
import { issueReviewReceipt, useReviewReceipt } from '../title-history/review-receipt';
import { inspectTitleHistorySchema } from '../../../infrastructure/database/titleHistorySchema';
import { TitleHistoryError } from '../title-history/title-history.validation';
import {
  persistTourLinks,
  persistTourRecord,
  readTourState,
  type TourState,
} from './tour.repository';
import { parseTourBrief, parseTourDraft, tourPathInputSchema } from './tour.validation';
import { buildTourReview } from './tour.review';
import type { TourContext, TourDraft, TourPathProposal, TourReview, TourRow } from './tour.types';
import { prepareTourTitleChange } from './tour-title-change';
import { persistTourReignDraft } from './tour-reign-draft.repository';

function context(state: TourState, targetId: number | null): TourContext {
  const pending = state.pendingReigns?.find((entry) => entry.tour_id === targetId);
  return {
    saveKey: state.title.saveKey,
    snapshot: state.snapshot,
    titleSnapshot: state.title.snapshot,
    gameDate: state.title.gameDate,
    schemaReady: state.title.schemaReady,
    targetId,
    regions: state.title.regions,
    venues: state.venues,
    venueCities: state.venueCities,
    scopes: availableTitleScopes(state.title).map((scope) => ({
      ...scope,
      label: `${state.title.regions.find((region) => region.id === scope.region_id)?.name ?? 'Global'} · ${scope.kind}`,
    })),
    trainerNames: Object.fromEntries(
      state.title.trainers
        .filter((trainer) =>
          [state.previous?.tour.trainer_a_id, state.previous?.tour.trainer_b_id].includes(
            trainer.id,
          ),
        )
        .map((trainer) => [trainer.id, trainer.name]),
    ),
    reignDraftsReady: state.reignDraftsReady,
    draft: state.previous
      ? {
          version: 1,
          saveKey: state.title.saveKey,
          snapshot: state.snapshot,
          record: state.previous,
          reigns: pending
            ? { ...pending.reigns, saveKey: state.title.saveKey, snapshot: state.title.snapshot }
            : null,
          reign_links: pending?.reign_links ?? state.previousLinks,
          ...(pending ? { reign_mode: 'unfinished' as const } : {}),
        }
      : null,
  };
}

export function getTourContext(
  selected: sqlite3.Database,
  id: number | null,
): Promise<TourContext> {
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, id);
    if (id !== null && !state.previous) throw new TitleHistoryError(404, 'Tour not found');
    return context(state, id);
  });
}

export function listTours(
  selected: sqlite3.Database,
  page: number,
  pageSize: number,
  regionId: number | undefined,
  purpose: TourRow['purpose'] | undefined = undefined,
  kind: string | undefined = undefined,
): Promise<{
  tours: Array<TourRow & { trainer_a_name: string; trainer_b_name: string }>;
  total: number;
}> {
  return withTitleConnection(selected, false, async (database) => {
    if (!(await inspectTitleHistorySchema(database)).hasTitleHistory)
      return { tours: [], total: 0 };
    const filters: string[] = [],
      parameters: Array<string | number> = [];
    if (regionId !== undefined) {
      filters.push('t.host_region_id=?');
      parameters.push(regionId);
    }
    if (purpose !== undefined) {
      filters.push('t.purpose=?');
      parameters.push(purpose);
    }
    if (kind !== undefined) {
      filters.push(
        'EXISTS(SELECT 1 FROM title_scope ts WHERE ts.id=t.contested_scope_id AND ts.kind=?)',
      );
      parameters.push(kind);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const total = (await queryOne<{ total: number }>(
      database,
      `SELECT COUNT(*) AS total FROM tour t ${where}`,
      parameters,
    ))!.total;
    const tours = await queryAll<TourRow & { trainer_a_name: string; trainer_b_name: string }>(
      database,
      `SELECT t.*, TRIM(COALESCE(a.fname,'')||' '||COALESCE(a.lname,'')) AS trainer_a_name,
        TRIM(COALESCE(b.fname,'')||' '||COALESCE(b.lname,'')) AS trainer_b_name FROM tour t
        JOIN trainer a ON a.id=t.trainer_a_id JOIN trainer b ON b.id=t.trainer_b_id ${where}
        ORDER BY t.starts_on DESC,t.id DESC LIMIT ? OFFSET ?`,
      [...parameters, pageSize, (page - 1) * pageSize],
    );
    return { tours, total };
  });
}

export function proposeTour(selected: sqlite3.Database, value: unknown): Promise<TourDraft> {
  const input = z
    .strictObject({
      saveKey: z.string(),
      snapshot: z.string(),
      tourId: z.number().int().positive().nullable(),
      brief: z.unknown(),
    })
    .safeParse(value);
  if (!input.success)
    throw new TitleHistoryError(400, 'Provide saveKey, snapshot, tourId and a tour brief');
  const brief = parseTourBrief(input.data.brief);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, input.data.tourId);
    if (input.data.saveKey !== state.title.saveKey || input.data.snapshot !== state.snapshot)
      throw new TitleHistoryError(409, 'Tour context changed; refresh before generating.');
    let record: TourDraft['record'];
    try {
      record = generateTourRecord(
        brief,
        state.venues,
        state.title.gameDate,
        seededRandom(brief.seed),
      );
    } catch (error) {
      throw new TitleHistoryError(
        400,
        error instanceof Error ? error.message : 'Cannot generate this tour',
      );
    }
    record.tour.id = input.data.tourId;
    const previous = context(state, input.data.tourId).draft;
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
    const review = buildTourReview(state, draft);
    if (review.issues.length)
      throw new TitleHistoryError(400, review.issues.map((issue) => issue.message).join('; '));
    return draft;
  });
}

export function proposeTourPath(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourPathProposal> {
  const input = tourPathInputSchema.parse(value);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, input.tourId);
    if (input.saveKey !== state.title.saveKey || input.snapshot !== state.snapshot)
      throw new TitleHistoryError(409, 'Tour context changed; refresh before proposing a route.');
    const region = state.title.regions.find((region) => region.id === input.region_id);
    if (!region) throw new TitleHistoryError(400, 'Unknown host region');
    try {
      return generateTourPath(
        state.venues,
        state.venueCities,
        { ...input, alola: region.name.toLowerCase() === 'alola' },
        seededRandom(input.seed),
      );
    } catch (error) {
      throw new TitleHistoryError(
        400,
        error instanceof Error ? error.message : 'Cannot propose a tour route',
      );
    }
  });
}

export function reviewTour(selected: sqlite3.Database, value: unknown): Promise<TourReview> {
  const draft = parseTourDraft(value);
  return withTitleConnection(selected, false, async (database) => {
    const review = buildTourReview(await readTourState(database, draft.record.tour.id), draft);
    const receipt = issueReviewReceipt('tour', draft);
    return { ...review, ...receipt, token: review.canApply ? receipt.token : null };
  });
}

export function proposeTourTitleChange(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourDraft> {
  const input = z
    .strictObject({
      draft: z.unknown(),
      championRegionId: z.number().int().positive().nullable().optional(),
    })
    .parse(value);
  const draft = parseTourDraft(input.draft);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    const base = buildTourReview(state, {
      ...draft,
      reigns: null,
      reign_links: [],
      reign_mode: undefined,
    });
    if (base.issues.length) throw new TitleHistoryError(400, base.issues[0].message);
    return prepareTourTitleChange(state, draft, input.championRegionId);
  });
}

export function proposeTourBattleReroll(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourDraft> {
  const input = z
    .strictObject({
      draft: z.unknown(),
      seed: z.string().min(1).max(200),
      locked: z.array(z.string().regex(/^[1-3]:[1-9]$/)).max(27),
      scores: z.boolean(),
    })
    .parse(value);
  const draft = parseTourDraft(input.draft);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    const before = buildTourReview(state, draft);
    if (before.issues.length)
      throw new TitleHistoryError(
        400,
        'Resolve the current proposal before rerolling: ' + before.issues[0].message,
      );
    let record: TourDraft['record'];
    try {
      record = rerollTourBattles(
        draft.record,
        input.locked,
        input.scores,
        seededRandom(input.seed),
      );
    } catch (error) {
      throw new TitleHistoryError(
        400,
        error instanceof Error ? error.message : 'Cannot reroll battle details',
      );
    }
    const proposal = { ...draft, record };
    const review = buildTourReview(state, proposal);
    if (review.issues.length) throw new TitleHistoryError(400, review.issues[0].message);
    return proposal;
  });
}

export function importTour(selected: sqlite3.Database, value: unknown): Promise<TourDraft> {
  const draft = parseTourDraft(value);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, draft.record.tour.id);
    if (draft.saveKey !== state.title.saveKey)
      throw new TitleHistoryError(409, 'This tour draft belongs to a different save');
    return draft;
  });
}

export async function applyTour(
  selected: sqlite3.Database,
  value: unknown,
): Promise<{ tourId: number }> {
  const input = z
    .strictObject({
      draft: z.unknown(),
      nonce: z.uuid(),
      token: z.string().regex(/^[a-f0-9]{64}$/),
      confirm: z.literal(true),
      confirmNewVenues: z.boolean().optional(),
    })
    .safeParse(value);
  if (!input.success)
    throw new TitleHistoryError(
      400,
      'Apply requires an exact reviewed draft, signed receipt and confirm=true',
    );
  const draft = parseTourDraft(input.data.draft);
  if (draft.new_venues?.length && input.data.confirmNewVenues !== true)
    throw new TitleHistoryError(400, 'Explicitly confirm creation of the reviewed new stadiums.');
  return useReviewReceipt('tour', draft, input.data, () =>
    withTitleConnection(selected, true, async (database) => {
      const state = await readTourState(database, draft.record.tour.id);
      const review = buildTourReview(state, draft);
      if (!review.canApply)
        throw new TitleHistoryError(
          409,
          review.issues[0]?.message ?? 'Upgrade this save before applying tours.',
        );
      const tourId = await persistTourRecord(database, draft);
      let reignIds = new Map<string, number>();
      if (review.titleReview)
        reignIds = await persistTitleDraft(
          database,
          await readTitleState(database),
          review.titleReview,
        );
      if (draft.reign_mode !== 'unfinished')
        await persistTourLinks(database, tourId, draft.reign_links, reignIds);
      if (state.reignDraftsReady) await persistTourReignDraft(database, tourId, draft);
      return { tourId };
    }),
  );
}
