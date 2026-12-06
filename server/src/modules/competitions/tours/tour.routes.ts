import { Router, type Request, type Response } from 'express';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { TitleHistoryError } from '../title-history/title-history.validation';
import {
  applyTour,
  getTourContext,
  importTour,
  listTours,
  proposeTour,
  proposeTourPath,
  proposeTourBattleReroll,
  proposeTourTitleChange,
  reviewTour,
} from './tour.service';
import { proposeTourMatchups } from './tour-matchups';

const positive = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.number().int().max(1000000));
const respond =
  (work: (request: Request) => Promise<unknown>) =>
  async (request: Request, response: Response): Promise<void> => {
    try {
      response.json({ data: await work(request) });
    } catch (error) {
      response
        .status(
          error instanceof z.ZodError
            ? 400
            : error instanceof TitleHistoryError
              ? error.status
              : 500,
        )
        .json({ error: error instanceof Error ? error.message : 'Tour request failed' });
    }
  };

export function createTourRouter(selected: () => sqlite3.Database): Router {
  const router = Router();
  router.get(
    '/',
    respond((request) => {
      const query = z
        .strictObject({
          page: positive.default(1),
          pageSize: positive.pipe(z.number().max(100)).default(20),
          regionId: positive.optional(),
          purpose: z.enum(['title', 'friendly', 'cup']).optional(),
          kind: z.enum(['champion', 'elite_four', 'grand_champion']).optional(),
        })
        .parse(request.query);
      return listTours(
        selected(),
        query.page,
        query.pageSize,
        query.regionId,
        query.purpose,
        query.kind,
      );
    }),
  );
  router.get(
    '/context',
    respond((request) => {
      const query = z.strictObject({ tourId: positive.optional() }).parse(request.query);
      return getTourContext(selected(), query.tourId ?? null);
    }),
  );
  router.post(
    '/proposals',
    respond((request) => proposeTour(selected(), request.body as unknown)),
  );
  router.post(
    '/route-proposals',
    respond((request) => proposeTourPath(selected(), request.body as unknown)),
  );
  router.post(
    '/matchup-proposals',
    respond((request) => proposeTourMatchups(selected(), request.body as unknown)),
  );
  router.post(
    '/battle-proposals',
    respond((request) => proposeTourBattleReroll(selected(), request.body as unknown)),
  );
  router.post(
    '/title-change-proposals',
    respond((request) => proposeTourTitleChange(selected(), request.body as unknown)),
  );
  router.post(
    '/import',
    respond((request) => importTour(selected(), request.body as unknown)),
  );
  router.post(
    '/review',
    respond((request) => reviewTour(selected(), request.body as unknown)),
  );
  router.post(
    '/apply',
    respond((request) => applyTour(selected(), request.body as unknown)),
  );
  return router;
}

export default createTourRouter(getActiveDB);
