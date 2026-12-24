import { RequestError } from '../../../infrastructure/http/request-error';
import { Router } from 'express';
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
import { getRegionTitleRecord, getTrainerTitleRecord } from './title-record.service';
import { positiveQuery } from '../shared/http';
import { titleKindSchema } from './title-history.validation';
import { respond } from '../../../infrastructure/http/respond';

const overviewQuery = z.strictObject({
  page: positiveQuery.default(1),
  pageSize: positiveQuery.pipe(z.number().max(100)).default(25),
});
const scopeQuery = z.strictObject({ kind: titleKindSchema, regionId: positiveQuery.optional() });

export function createTitleHistoryRouter(selected: () => sqlite3.Database): Router {
  const router = Router();
  router.get(
    '/',
    respond((request) => {
      const query = overviewQuery.parse(request.query);
      return getTitleOverview(selected(), query.page, query.pageSize);
    }),
  );
  router.get(
    '/scope',
    respond((request) => {
      const { kind, regionId } = scopeQuery.parse(request.query);
      if ((kind === 'grand_champion') !== (regionId === undefined)) {
        throw new RequestError(400, 'Regional titles need regionId; Grand Champion is global');
      }
      return getTitleScope(selected(), { kind, region_id: regionId ?? null });
    }),
  );
  router.get(
    '/trainers/:id',
    respond((request) => getTrainerTitleRecord(selected(), positiveQuery.parse(request.params.id))),
  );
  router.get(
    '/regions/:id',
    respond((request) => getRegionTitleRecord(selected(), positiveQuery.parse(request.params.id))),
  );
  router.post(
    '/import',
    respond((request) => importTitleSource(selected(), request.body)),
  );
  router.get(
    '/draft',
    respond(() => getSavedTitleDraft(selected())),
  );
  router.post(
    '/draft',
    respond((request) => saveUnfinishedTitleDraft(selected(), request.body)),
  );
  router.post(
    '/review',
    respond((request) => reviewTitleDraft(selected(), request.body)),
  );
  router.post(
    '/apply',
    respond((request) => applyTitleDraft(selected(), request.body)),
  );
  return router;
}

export default createTitleHistoryRouter(getActiveDB);
