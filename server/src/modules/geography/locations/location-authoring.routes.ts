import { Router } from 'express';
import { applyLocations, getAuthoringContext, previewLocations } from './location-authoring.controller';

const router: Router = Router();
router.get('/regions/:regionId', getAuthoringContext);
router.post('/preview', previewLocations);
router.post('/apply', applyLocations);
export default router;
