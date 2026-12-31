import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';

export interface AsyncDataState<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  reload: (options?: { silent?: boolean }) => Promise<T | null>;
  setData: (value: T | null | ((previous: T | null) => T | null)) => void;
}

/**
 * Loads async data while keeping the last successful result during refreshes,
 * ignoring stale responses when inputs change quickly.
 */
export function useAsyncData<T>(loader: () => Promise<T>, deps: DependencyList): AsyncDataState<T> {
  const [data, setDataState] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const runIdRef = useRef(0);

  const reload = useCallback(async (options?: { silent?: boolean }): Promise<T | null> => {
    const id = ++runIdRef.current;
    if (!options?.silent) setLoading(true);
    setError(null);
    try {
      const result = await loaderRef.current();
      if (id === runIdRef.current) {
        setDataState(result);
        setLoading(false);
        setError(null);
      }
      return result;
    } catch (err) {
      if (id === runIdRef.current) {
        setError(err);
        setLoading(false);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      runIdRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const setData = useCallback((value: T | null | ((previous: T | null) => T | null)) => {
    setDataState((prev) => (typeof value === 'function' ? (value as (p: T | null) => T | null)(prev) : value));
  }, []);

  return { data, loading, error, reload, setData };
}

/** Reloads data silently whenever the screen regains focus after first mount. */
export function useReloadOnReturn(reload: (options?: { silent?: boolean }) => unknown): void {
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return undefined;
      }
      void reload({ silent: true });
      return undefined;
    }, [reload])
  );
}

export function useDebouncedValue<T>(value: T, delayMs = 220): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
