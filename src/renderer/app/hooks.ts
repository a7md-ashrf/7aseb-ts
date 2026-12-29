import { useCallback, useEffect, useState } from 'react';
import { toAppError, type AppError } from '@shared/domain/errors';

export interface AsyncResource<T> {
  loading: boolean;
  data: T | null;
  error: AppError | null;
  refresh: () => void;
}

/**
 * Minimal React equivalent of Dioxus `use_resource`: re-runs when `deps`
 * change or `refresh()` is called, ignores stale results, and exposes the
 * AppError key/detail on failure.
 */
export function useAsyncResource<T>(loader: () => Promise<T>, deps: unknown[]): AsyncResource<T> {
  const [state, setState] = useState<{ loading: boolean; data: T | null; error: AppError | null }>({
    loading: true,
    data: null,
    error: null,
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Mark the resource as loading while the new request is in flight.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((previous) => ({ ...previous, loading: true, error: null }));
    loader()
      .then((data) => {
        if (!cancelled) {
          setState({ loading: false, data, error: null });
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setState({ loading: false, data: null, error: toAppError(failure) });
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  return { ...state, refresh };
}
