import { Router } from 'express';
import { getActiveDB, getActiveDBFor } from '../../infrastructure/database/activeSave';
import { respond } from '../../infrastructure/http/respond';
import { advance } from './advance/advance.service';
import { stopPlaying } from './advance/skip';
import { getSeasonCalendar } from './calendar/calendar.service';

const router: Router = Router();

router.get('/calendar', respond((request) => getSeasonCalendar(getActiveDB(), request.query)));
router.post('/advance', respond((request) => advance(getActiveDBFor(request.query.save), request.body as unknown)));
router.post('/stop', respond((request) => stopPlaying(getActiveDBFor(request.query.save))));

export default router;
