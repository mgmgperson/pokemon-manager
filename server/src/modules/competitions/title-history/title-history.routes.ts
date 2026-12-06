import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type sqlite3 from 'sqlite3';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import {
  applyTitleDraft,
  getTitleOverview,
  getTitleScope,
  reviewTitleDraft,
} from './title-history.service';
import { importTitleSource } from './title-history.import';
import { getSavedTitleDraft, saveUnfinishedTitleDraft } from './title-history.drafts';
import { titleKindSchema, TitleHistoryError } from './title-history.validation';

const positiveQuery = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.number().int().max(1000000));
const keyQuery = z.strictObject({ kind: titleKindSchema, regionId: positiveQuery.optional() });
const respond =
  (work: (request: Request) => Promise<unknown>) =>
  async (request: Request, response: Response): Promise<void> => {
    try {
      response.json({ data: await work(request) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        response.status(400).json({ error: error.issues.map((issue) => issue.message).join('; ') });
        return;
      }
      response
        .status(error instanceof TitleHistoryError ? error.status : 500)
        .json({ error: error instanceof Error ? error.message : 'Title-history request failed' });
    }
  };

export function createTitleHistoryRouter(selected: () => sqlite3.Database): Router {
  const router = Router();
  router.get(
    '/',
    respond(async (request) => {
      const query = z
        .strictObject({
          page: positiveQuery.default(1),
          pageSize: positiveQuery.pipe(z.number().max(100)).default(25),
        })
        .parse(request.query);
      return getTitleOverview(selected(), query.page, query.pageSize);
    }),
  );
  router.get(
    '/scope',
    respond(async (request) => {
      const query = keyQuery.parse(request.query);
      if ((query.kind === 'grand_champion') !== (query.regionId === undefined))
        throw new TitleHistoryError(400, 'Regional titles need regionId; Grand Champion is global');
      return getTitleScope(selected(), { kind: query.kind, region_id: query.regionId ?? null });
    }),
  );
  router.post(
    '/import',
    respond((request) => importTitleSource(selected(), request.body as unknown)),
  );
  router.get(
    '/draft',
    respond(() => getSavedTitleDraft(selected())),
  );
  router.post(
    '/draft',
    respond((request) => saveUnfinishedTitleDraft(selected(), request.body as unknown)),
  );
  router.post(
    '/review',
    respond((request) => reviewTitleDraft(selected(), request.body as unknown)),
  );
  router.post(
    '/apply',
    respond((request) => applyTitleDraft(selected(), request.body as unknown)),
  );
  return router;
}

export default createTitleHistoryRouter(getActiveDB);
