import { Router } from 'express';
import { getRegion, listRegions } from './region.controller';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { createStadiumHandlers } from '../stadiums/stadium.controller';

const router: Router = Router();

router.get('/', listRegions);
router.get('/:id', getRegion);
router.get('/:id/stadiums', createStadiumHandlers(getActiveDB).list);

export default router;
