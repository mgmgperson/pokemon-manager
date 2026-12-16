import type { Request, RequestHandler, Response } from 'express';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { addCityStadium, listStadiumCities, StadiumError } from './stadium.service';

function sendError(response: Response, error: unknown): void {
  if (error instanceof z.ZodError) {
    response.status(400).json({ error: error.issues.map(issue => issue.message).join('; ') });
    return;
  }
  const status = error instanceof StadiumError ? error.status : 500;
  const message = error instanceof StadiumError ? error.message : 'Stadium request failed';
  response.status(status).json({ error: message });
}

export function createStadiumHandlers(selected: () => sqlite3.Database): { list: RequestHandler; create: RequestHandler } {
  return {
    list: async (request: Request, response: Response): Promise<void> => {
      try {
        response.json({ data: await listStadiumCities(selected(), request.params.id, request.query) });
      } catch (error) {
        sendError(response, error);
      }
    },
    create: async (request: Request, response: Response): Promise<void> => {
      try {
        response.status(201).json({ data: await addCityStadium(selected(), request.params.id, request.body as unknown) });
      } catch (error) {
        sendError(response, error);
      }
    },
  };
}
