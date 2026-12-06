import { type Request, type Response } from 'express';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { CityLocationError, parseGeographyId } from '../cities/city-location.service';
import { applyLocationDrafts, getLocationAuthoringContext, previewLocationDrafts } from './location-authoring.service';

function sendError(response: Response, error: unknown): void {
  response.status(error instanceof CityLocationError ? error.status : 500)
    .json({ error: error instanceof Error ? error.message : 'Location authoring failed' });
}
export async function getAuthoringContext(request: Request<{ regionId: string }>, response: Response): Promise<void> {
  try { response.json({ data: await getLocationAuthoringContext(getActiveDB(), parseGeographyId(request.params.regionId)) }); }
  catch (error) { sendError(response, error); }
}
export async function previewLocations(request: Request<Record<string, never>, unknown, unknown>, response: Response): Promise<void> {
  try { response.json({ data: await previewLocationDrafts(getActiveDB(), request.body) }); }
  catch (error) { sendError(response, error); }
}
export async function applyLocations(request: Request<Record<string, never>, unknown, unknown>, response: Response): Promise<void> {
  try { response.json({ data: await applyLocationDrafts(getActiveDB(), request.body) }); }
  catch (error) { sendError(response, error); }
}
