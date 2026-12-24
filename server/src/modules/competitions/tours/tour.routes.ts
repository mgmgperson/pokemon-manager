import { Router } from 'express';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { positiveQuery } from '../shared/http';
import { titleKindSchema } from '../title-history/title-history.validation';
import {
  applyTour,
  getTourContext,
  importTour,
  listTours,
  proposeTour,
  proposeTourBattleReroll,
  proposeTourPath,
  proposeTourTitleChange,
  reviewTour,
} from './tour.service';
import { proposeTourMatchups } from './tour-matchups';
import { applyTourBatch, getTourBatchOutline, proposeTourBatch } from './tour-batch';
import { draftTourYears } from './tour-years-draft';
import { getTourView } from './tour-view.service';
import { respond } from '../../../infrastructure/http/respond';

const listQuery = z.strictObject({
  page: positiveQuery.default(1),
  pageSize: positiveQuery.pipe(z.number().max(100)).default(20),
  regionId: positiveQuery.optional(),
  purpose: z.enum(['title', 'friendly']).optional(),
  kind: titleKindSchema.optional(),
  named: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});
const contextQuery = z.strictObject({ tourId: positiveQuery.optional() });

const postRoutes: Record<string, (database: sqlite3.Database, body: unknown) => Promise<unknown>> =
  {
    '/proposals': proposeTour,
    '/route-proposals': proposeTourPath,
    '/matchup-proposals': proposeTourMatchups,
    '/battle-proposals': proposeTourBattleReroll,
    '/title-change-proposals': proposeTourTitleChange,
    '/import': importTour,
    '/review': reviewTour,
    '/apply': applyTour,
    '/batch-outline': getTourBatchOutline,
    '/batch-proposals': proposeTourBatch,
    '/batch-apply': applyTourBatch,
    '/years-draft': draftTourYears,
  };

export function createTourRouter(selected: () => sqlite3.Database): Router {
  const router = Router();
  router.get(
    '/',
    respond((request) => listTours(selected(), listQuery.parse(request.query))),
  );
  router.get(
    '/context',
    respond((request) =>
      getTourContext(selected(), contextQuery.parse(request.query).tourId ?? null),
    ),
  );
  router.get(
    '/:id',
    respond((request) => getTourView(selected(), positiveQuery.parse(request.params.id))),
  );
  for (const [path, handler] of Object.entries(postRoutes)) {
    router.post(
      path,
      respond((request) => handler(selected(), request.body as unknown)),
    );
  }
  return router;
}

export default createTourRouter(getActiveDB);
