import { useCallback, useState } from 'react';
import { titleError } from '../titleHistoryData';

export interface Task {
  working: boolean;
  failure: string;
  setFailure: (message: string) => void;
  /** Runs work once at a time, keeping its error message instead of throwing. */
  run: (work: () => Promise<void>) => Promise<void>;
}

/** Tracks one async action; `onBusy` mirrors the working flag to a parent. */
export function useTask(onBusy?: (busy: boolean) => void): Task {
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState('');
  const run = useCallback(
    async (work: () => Promise<void>): Promise<void> => {
      setWorking(true);
      onBusy?.(true);
      setFailure('');
      try {
        await work();
      } catch (error) {
        setFailure(titleError(error));
      } finally {
        setWorking(false);
        onBusy?.(false);
      }
    },
    [onBusy],
  );
  return { working, failure, setFailure, run };
}
