import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequestError } from './request-error';

/**
 * Status and message for a failed request: invalid input and `RequestError`s are the
 * caller's problem (4xx); anything else is an unexpected server failure (500).
 */
export function errorResponse(error: unknown): { status: number; message: string } {
  if (error instanceof z.ZodError) {
    return { status: 400, message: error.issues.map((issue) => issue.message).join('; ') };
  }
  if (error instanceof RequestError) return { status: error.status, message: error.message };
  return { status: 500, message: error instanceof Error ? error.message : 'Request failed' };
}

/** Sends `{ error, ...extra }` with the error's status; unexpected failures are logged. */
export function sendError(response: Response, error: unknown, extra: object = {}): void {
  const { status, message } = errorResponse(error);
  if (status >= 500) console.error(error);
  response.status(status).json({ ...extra, error: message });
}

/** Wraps a handler so results become `{ data }` and failures `{ error }`. */
export const respond =
  (work: (request: Request) => unknown) =>
  async (request: Request, response: Response): Promise<void> => {
    try {
      response.json({ data: await work(request) });
    } catch (error) {
      sendError(response, error);
    }
  };
