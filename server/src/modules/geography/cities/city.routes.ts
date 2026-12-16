import { Router } from 'express';
import { createCityController, getCity, listCities, updateCityController } from './city.controller';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { createStadiumHandlers } from '../stadiums/stadium.controller';

const router: Router = Router();

router.get('/', listCities);
router.post('/', createCityController);
router.get('/:id', getCity);
router.put('/:id', updateCityController);
router.post('/:id/stadiums', createStadiumHandlers(getActiveDB).create);

export default router;
