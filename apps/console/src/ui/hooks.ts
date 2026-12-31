import { useCallback, useEffect, useRef, useState } from 'react';
import { RequestError } from '../api/client.ts';
import { useRouter } from '../router.tsx';

export type Loaded<T> =
  | { state: 'loading'; data: undefined; error: undefined }
  | { state: 'ready'; data: T; error: undefined }
  | { state: 'failed'; data: undefined; error: unknown };

/**
 * Loads data for a view. `key` names what is loaded: another key starts again.
 * With `everyMs` it repeats while the page is visible, and an error of a
 * repetition keeps the last data.
 */
export function useLoaded<T>(
  key: string,
  load: () => Promise<T>,
  { everyMs }: { everyMs?: number | undefined } = {},
): Loaded<T> & {
  reload: () => Promise<void>;
  /** A repetition failed, so the data can be outdated. */
  isStale: boolean;
} {
  const [result, setResult] = useState<{
    key: string;
    loaded: Loaded<T>;
    isStale: boolean;
  }>();
  const latest = useRef({ key, load });
  latest.current = { key, load };

  const run = useCallback(async () => {
    const { key: started, load: work } = latest.current;
    let loaded: Loaded<T>;
    try {
      loaded = { state: 'ready', data: await work(), error: undefined };
    } catch (error) {
      loaded = { state: 'failed', data: undefined, error };
    }
    if (latest.current.key !== started) return;
    setResult((before) =>
      loaded.state === 'failed' &&
      before?.key === started &&
      before.loaded.state === 'ready'
        ? { ...before, isStale: true }
        : { key: started, loaded, isStale: false },
    );
  }, []);

  useEffect(() => {
    void run();
  }, [key, run]);

  useEffect(() => {
    if (everyMs === undefined) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void run();
    }, everyMs);
    return () => clearInterval(timer);
  }, [key, everyMs, run]);

  const current = result?.key === key ? result : undefined;
  return {
    ...(current?.loaded ?? {
      state: 'loading',
      data: undefined,
      error: undefined,
    }),
    isStale: current?.isStale ?? false,
    reload: run,
  };
}

/** Runs one action at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const isRunning = useRef(false);

  const run = useCallback(async (work: () => Promise<void>) => {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(failure);
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

export const fieldErrorsOf = (error: unknown) =>
  error instanceof RequestError ? error.fieldErrors : [];

/** The current time, which moves on every `everyMs`. */
export function useNow(everyMs = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Asks before a form with changes is left. */
export function useUnsavedGuard(isDirty: boolean, question: string): void {
  const { setGuard } = useRouter();
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    setGuard(() => window.confirm(question));
    return () => {
      removeEventListener('beforeunload', warn);
      setGuard(null);
    };
  }, [isDirty, question, setGuard]);
}
