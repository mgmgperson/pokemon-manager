import { type Request, type Response } from 'express';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { findAllCities, findCityById, type CityWriteInput } from './city.repository';
import { CityUpdateError, createCityDetails, updateCityDetails, type CityUpdateInput } from './city.service';
import { sendError } from '../../../infrastructure/http/respond';

export function sendCityError(response: Response, error: unknown): void {
  sendError(response, error, error instanceof CityUpdateError ? { leader: error.leader } : {});
}

export async function listCities(_request: Request, response: Response): Promise<void> {
  try {
    response.json({ message: 'success', data: await findAllCities(getActiveDB()) });
  } catch (error) {
    sendError(response, error);
  }
}

export async function createCityController(
  request: Request<Record<string, never>, unknown, CityWriteInput>,
  response: Response
): Promise<void> {
  try {
    const city = await createCityDetails(getActiveDB(), request.body);
    response.json({
      message: 'City created successfully',
      data: city,
    });
  } catch (error) {
    sendCityError(response, error);
  }
}

export async function getCity(request: Request<{ id: string }>, response: Response): Promise<void> {
  try {
    const city = await findCityById(getActiveDB(), request.params.id);
    if (!city) {
      response.status(404).json({ message: 'City not found' });
      return;
    }
    response.json({ message: 'success', data: city });
  } catch (error) {
    sendError(response, error);
  }
}

export async function updateCityController(
  request: Request<{ id: string }, unknown, CityUpdateInput>,
  response: Response
): Promise<void> {
  try {
    await updateCityDetails(getActiveDB(), request.params.id, request.body);
    response.json({ message: 'City updated successfully', data: { id: request.params.id } });
  } catch (error) {
    sendCityError(response, error);
  }
}
