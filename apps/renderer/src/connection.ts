import { loopbackPaths, STATE_TIMEOUT_MS } from '@lumora/contracts';

const RECONNECT_MS = 1_000;

/**
 * Keeps a state stream open. It also replaces a stream that is open but
 * silent, and one that the browser would give up on.
 */
export function connect(onState: (data: string) => void): void {
  const source = new EventSource(loopbackPaths.state);
  let silence = setTimeout(reconnect, STATE_TIMEOUT_MS);

  source.onmessage = ({ data }) => {
    clearTimeout(silence);
    silence = setTimeout(reconnect, STATE_TIMEOUT_MS);
    onState(String(data));
  };
  source.onerror = reconnect;

  function reconnect() {
    clearTimeout(silence);
    source.onerror = null;
    source.close();
    setTimeout(() => connect(onState), RECONNECT_MS);
  }
}
