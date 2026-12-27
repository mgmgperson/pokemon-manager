import type sqlite3 from 'sqlite3';
import { RequestError } from '../../../infrastructure/http/request-error';

interface Skip {
  stopping: boolean;
  finished: Promise<null>;
}

/** The saves playing days right now, by their open connection. Only in memory, so a restart ends them. */
const skips = new Map<sqlite3.Database, Skip>();

export const isPlaying = (selected: sqlite3.Database): boolean => skips.has(selected);

/** Lets the day being played finish, and its summary be written, then plays no more. */
export async function stopPlaying(selected: sqlite3.Database): Promise<void> {
  const skip = skips.get(selected);
  if (!skip) return;
  skip.stopping = true;
  await skip.finished;
}

/** Runs one skip at a time for each save. The work asks after every day whether it should stop. */
export async function playAlone<T>(selected: sqlite3.Database, play: (isStopping: () => boolean) => Promise<T>): Promise<T> {
  if (skips.has(selected)) throw new RequestError(409, 'Days are already being played. Nothing more was played.');
  const { promise: finished, resolve: finish } = Promise.withResolvers<null>();
  const skip: Skip = { stopping: false, finished };
  skips.set(selected, skip);
  try {
    return await play(() => skip.stopping);
  } finally {
    skips.delete(selected);
    finish(null);
  }
}
