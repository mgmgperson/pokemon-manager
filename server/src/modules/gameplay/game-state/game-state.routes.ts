import { Router } from 'express';
import { respond } from '../../../infrastructure/http/respond';
import { getActiveTrainer, getHomeGameState, playAs } from './game-state.controller';

const router: Router = Router();

router.get('/home', getHomeGameState);
router.get('/active-trainer', getActiveTrainer);
router.put('/active-trainer', respond(playAs));

export default router;
