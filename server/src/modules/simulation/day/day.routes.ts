import { Router } from 'express';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { respond } from '../../../infrastructure/http/respond';
import { advanceDays } from './day.service';

const router: Router = Router();

router.post('/advance', respond((request) => advanceDays(getActiveDB(), request.body as unknown)));

export default router;
