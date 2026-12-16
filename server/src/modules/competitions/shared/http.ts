import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequestError } from '../../../infrastructure/http/request-error';

export const positiveQuery = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.number().int().max(1000000));

function errorResponse(error: unknown): { status: number; message: string } {
  if (error instanceof z.ZodError) {
    return { status: 400, message: error.issues.map((issue) => issue.message).join('; ') };
  }
  if (error instanceof RequestError) return { status: error.status, message: error.message };
  return { status: 500, message: error instanceof Error ? error.message : 'Request failed' };
}

/** Wraps a handler so results become `{ data }` and failures `{ error }`. */
export const respond =
  (work: (request: Request) => unknown) =>
  async (request: Request, response: Response): Promise<void> => {
    try {
      response.json({ data: await work(request) });
    } catch (error) {
      const { status, message } = errorResponse(error);
      response.status(status).json({ error: message });
    }
  };
