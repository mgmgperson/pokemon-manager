import { useEffect, useState } from 'react';
import { titleError } from '../titleHistoryData';

export interface BrowserAutosave {
  /** Why autosave is paused; empty while it runs. */
  cacheError: string;
  pauseAutosave: (message: string) => void;
  resumeAutosave: () => void;
}

/**
 * Keeps `value` in localStorage under `storageKey` (null removes it). Autosave
 * pauses after a failure so a bad write never overwrites the stored copy.
 */
export function useBrowserAutosave(
  storageKey: string,
  value: unknown,
  ready = true,
  initialError = '',
): BrowserAutosave {
  const [cacheError, setCacheError] = useState(initialError);
  useEffect(() => {
    if (!ready || cacheError) return;
    try {
      if (value === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(value));
    } catch (error) {
      setCacheError(`Local autosave failed: ${titleError(error)}. Export JSON before leaving.`);
    }
  }, [storageKey, value, ready, cacheError]);
  return {
    cacheError,
    pauseAutosave: setCacheError,
    resumeAutosave: () => {
      setCacheError('');
    },
  };
}
