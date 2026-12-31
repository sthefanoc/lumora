import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type ReactNode,
} from 'react';

/** Addresses of views, with the history of the browser. */

interface Router {
  path: string;
  /** Asks first when a form has unsaved changes, unless they were saved. */
  navigate: (
    path: string,
    options?: { replace?: boolean; saved?: boolean },
  ) => void;
  /** Gives the current view its lasting address, for example after a save. */
  rename: (path: string) => void;
  setGuard: (guard: (() => boolean) | null) => void;
}

const RouterContext = createContext<Router | null>(null);

export function useRouter(): Router {
  const router = useContext(RouterContext);
  if (!router) throw new Error('Expected a RouterProvider');
  return router;
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(location.pathname);
  const [guard] = useState<{ current: (() => boolean) | null }>({
    current: null,
  });

  useEffect(() => {
    let shown = location.pathname;
    const follow = () => {
      if (guard.current && !guard.current()) {
        history.pushState(null, '', shown);
        return;
      }
      shown = location.pathname;
      setPath(shown);
    };
    const remember = () => {
      shown = location.pathname;
    };
    addEventListener('popstate', follow);
    addEventListener('lumora:navigated', remember);
    return () => {
      removeEventListener('popstate', follow);
      removeEventListener('lumora:navigated', remember);
    };
  }, [guard]);

  const router = useMemo<Router>(
    () => ({
      path,
      navigate: (next, { replace = false, saved = false } = {}) => {
        if (!saved && guard.current && !guard.current()) return;
        if (replace) history.replaceState(null, '', next);
        else history.pushState(null, '', next);
        dispatchEvent(new Event('lumora:navigated'));
        // `next` can also hold a query or a fragment.
        setPath(location.pathname);
        scrollTo(0, 0);
      },
      rename: (next) => {
        history.replaceState(null, '', next);
        dispatchEvent(new Event('lumora:navigated'));
      },
      setGuard: (next) => {
        guard.current = next;
      },
    }),
    [path, guard],
  );
  return <RouterContext value={router}>{children}</RouterContext>;
}

/** A real link, so it can be opened in a new tab. */
export function Link({
  to,
  ...rest
}: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { navigate } = useRouter();
  return (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        navigate(to);
      }}
    />
  );
}

/** Values of the `:name` parts, or null when the path differs. */
export function match(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const expected = pattern.split('/');
  const actual = path.replace(/(.)\/$/, '$1').split('/');
  if (expected.length !== actual.length) return null;
  const values: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    const value = actual[index]!;
    if (part.startsWith(':')) {
      // Every ID is a UUID. Anything else leads nowhere.
      if (!/^[0-9a-f-]{36}$/i.test(value)) return null;
      values[part.slice(1)] = value;
    } else if (part !== value) {
      return null;
    }
  }
  return values;
}
