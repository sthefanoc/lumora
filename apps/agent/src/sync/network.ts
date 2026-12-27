import { readFileSync } from 'node:fs';

const INTERVAL_MS = 1_000;

/**
 * Default routes from the kernel. One appears when the device has an address
 * again. These files need no extra rights, unlike a netlink socket.
 */
export function defaultRoutes(directory = '/proc/net'): Set<string> {
  const lines = (name: string) => {
    try {
      return readFileSync(`${directory}/${name}`, 'utf8').split('\n');
    } catch {
      return [];
    }
  };
  const routes = new Set<string>();
  for (const line of lines('route')) {
    const [device, destination, gateway, , , , , mask] = line.split(/\s+/);
    if (destination === '00000000' && mask === '00000000') {
      routes.add(`${device} ${gateway}`);
    }
  }
  for (const line of lines('ipv6_route')) {
    const [destination, length, , , gateway, , , , , device] =
      line.split(/\s+/);
    if (length === '00' && /^0{32}$/.test(destination!) && device !== 'lo') {
      routes.add(`${device} ${gateway}`);
    }
  }
  return routes;
}

/** Calls back when a default route appears. Returns how to stop. */
export function watchNetwork(
  onReturn: () => void,
  read: () => Set<string> = defaultRoutes,
): () => void {
  let known = read();
  const timer = setInterval(() => {
    const current = read();
    const isNew = [...current].some((route) => !known.has(route));
    known = current;
    if (isNew) onReturn();
  }, INTERVAL_MS);
  return () => {
    clearInterval(timer);
  };
}
