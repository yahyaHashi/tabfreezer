import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { api } from '@/lib/api';
import { STORAGE_KEYS } from '@/lib/constants';
import type { AppState } from '@/lib/types';
import { toMessage } from './errors';

/**
 * Keeps a page in sync with the background: polls while open and refreshes
 * immediately whenever the background writes session, settings or history.
 */
export function useAppState(): {
  state: AppState | null;
  error: string | null;
  refresh: () => Promise<void>;
} {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api.getState());
      setError(null);
    } catch (err) {
      setError(toMessage(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = setInterval(() => void refresh(), 2500);
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (
        area === 'local' &&
        (STORAGE_KEYS.session in changes ||
          STORAGE_KEYS.settings in changes ||
          STORAGE_KEYS.history in changes)
      ) {
        void refresh();
      }
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      clearInterval(poll);
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [refresh]);

  return { state, error, refresh };
}
