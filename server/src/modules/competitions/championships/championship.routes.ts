import { Router } from 'express';
import type sqlite3 from 'sqlite3';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { respond } from '../../../infrastructure/http/respond';
import { championshipOptions, draftChampionships } from './championship-draft';
import { saveChampionships } from './championship-save';

export function createChampionshipRouter(selected: () => sqlite3.Database): Router {
  const router = Router();
  router.post('/draft', respond((request) => draftChampionships(selected(), request.body as unknown)));
  router.post('/options', respond((request) => championshipOptions(selected(), request.body as unknown)));
  router.post('/save', respond((request) => saveChampionships(selected(), request.body as unknown)));
  return router;
}

export default createChampionshipRouter(getActiveDB);
