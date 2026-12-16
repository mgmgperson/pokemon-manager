import { type Request, type Response } from 'express';
import { getActiveDB } from '../../../infrastructure/database/activeSave';
import { findLeagueOverview } from './league.repository';
import { sendError } from '../../../infrastructure/http/respond';

export async function getLeagueOverview(_request: Request, response: Response): Promise<void> {
  try {
    const leagueOverview = await findLeagueOverview(getActiveDB());
    response.json({ message: 'success', data: leagueOverview });
  } catch (error) {
    sendError(response, error);
  }
}
