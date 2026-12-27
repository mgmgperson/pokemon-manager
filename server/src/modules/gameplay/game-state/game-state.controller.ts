import { type Request, type Response } from 'express';
import { z } from 'zod';
import { getActiveDB, getActiveDBFor, getActiveSaveCode } from '../../../infrastructure/database/activeSave';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { RequestError } from '../../../infrastructure/http/request-error';
import { findSaveName } from '../../save-management/saves/save.service';
import { isPlaying, stopPlaying } from '../../simulation/advance/skip';
import { findActiveTrainerId, findLatestGameState, setActiveTrainer } from './game-state.repository';

const playAsInput = z.strictObject({ trainer_id: z.number().int().positive() });

export async function getHomeGameState(_request: Request, response: Response): Promise<void> {
  try {
    const database = getActiveDB();
    const gameState = await findLatestGameState(database);

    if (!gameState) {
      response.status(404).json({ message: 'No game state found' });
      return;
    }

    const code = getActiveSaveCode();
    const save = { code, name: code && (await findSaveName(code)) };
    response.json({ message: 'success', data: { ...gameState, save, playing: isPlaying(database) } });
  } catch (error) {
    response.status(400).json({ error: (error as Error).message });
  }
}

export async function getActiveTrainer(_request: Request, response: Response): Promise<void> {
  try {
    const activeTrainerId = await findActiveTrainerId(getActiveDB());

    if (activeTrainerId === null) {
      response.status(404).json({ message: 'No game state found' });
      return;
    }

    response.json({
      message: 'success',
      data: { active_trainer_id: activeTrainerId },
    });
  } catch (error) {
    response.status(400).json({ error: (error as Error).message });
  }
}

export async function playAs(request: Request): Promise<{ trainer_id: number }> {
  const input = playAsInput.parse(request.body);
  const selected = getActiveDBFor(request.query.save);
  // The days played so far belong to the trainer they were played as.
  await stopPlaying(selected);
  const changed = await withSaveConnection(selected, true, (database) => setActiveTrainer(database, input.trainer_id));
  if (!changed) throw new RequestError(404, 'Only an active trainer can be played');
  return input;
}
