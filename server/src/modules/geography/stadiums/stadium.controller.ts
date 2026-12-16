import type { Request, RequestHandler, Response } from 'express';
import type sqlite3 from 'sqlite3';
import { addCityStadium, listStadiumCities } from './stadium.service';
import { sendError } from '../../../infrastructure/http/respond';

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
