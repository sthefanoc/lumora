import {
  createSignIn,
  discover,
  redeem,
  refresh,
  SignInError,
  signOutUrl,
  type OidcConfig,
  type PendingSignIn,
  type Provider,
  type Tokens,
} from './oidc.ts';

/**
 * The sign-in of this tab. Tokens exist only in the private fields below: no
 * browser storage, URL or global holds them (decision 0007).
 */

/** Holds one sign-in in progress, never a token of the API. */
const PENDING_KEY = 'lumora.sign-in';
/** Set while signed in, so that a reload signs in again by itself. */
const ACTIVE_KEY = 'lumora.signed-in';
const CHANNEL = 'lumora.sign-in';
/** Renews a little early, because a request also takes time. */
const RENEWAL_MARGIN_MS = 30_000;

interface StoredSignIn extends PendingSignIn {
  /** Address inside the console, with the fragment of an invitation. */
  returnTo: string;
}

export class Session {
  readonly config: OidcConfig;
  #provider: Promise<Provider> | null = null;
  #tokens: Tokens | null = null;
  #renewal: Promise<string> | null = null;
  #waiting: { resolve: (token: string) => void }[] = [];
  /** Tells the page to ask for a new sign-in. */
  onExpired: (expired: boolean) => void = () => undefined;

  constructor(config: OidcConfig) {
    this.config = config;
  }

  static async load(): Promise<Session> {
    const response = await fetch('/config.json');
    if (!response.ok) throw new SignInError('config');
    return new Session((await response.json()) as OidcConfig);
  }

  get isSignedIn(): boolean {
    return this.#tokens !== null;
  }

  get wasSignedIn(): boolean {
    return sessionStorage.getItem(ACTIVE_KEY) !== null;
  }

  /** Leaves the page. */
  async signIn(returnTo: string, { mfa = false } = {}): Promise<void> {
    const { url, pending } = await createSignIn(
      await this.#discover(),
      this.config,
      { mfa },
    );
    const stored: StoredSignIn = { ...pending, returnTo };
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(stored));
    location.assign(url);
  }

  /** Completes the sign-in on `/callback`. Returns where to continue. */
  async complete(answer: URLSearchParams): Promise<string> {
    const stored = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (stored === null) throw new SignInError('state');
    const { returnTo, ...pending } = JSON.parse(stored) as StoredSignIn;
    this.#tokens = await redeem(
      await this.#discover(),
      this.config,
      pending,
      answer,
    );
    sessionStorage.setItem(ACTIVE_KEY, '1');
    return returnTo;
  }

  /**
   * Passes the answer to the tab that opened this window for a new sign-in.
   * The code is useless without the verifier, which only that tab has.
   */
  static handOver(answer: URLSearchParams): void {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(answer.toString());
    channel.close();
  }

  /** Whether this window was opened to renew the sign-in of another tab. */
  static isRenewalWindow(answer: URLSearchParams): boolean {
    const stored = sessionStorage.getItem(PENDING_KEY);
    return (
      stored === null ||
      (JSON.parse(stored) as StoredSignIn).state !== answer.get('state')
    );
  }

  /**
   * A valid access token. Without one that can be renewed silently it waits
   * for the person to sign in again, so that nothing they typed is lost.
   */
  async accessToken(): Promise<string> {
    const tokens = this.#tokens;
    if (tokens && performance.now() < tokens.expiresAt - RENEWAL_MARGIN_MS) {
      return tokens.accessToken;
    }
    this.#renewal ??= this.#renew().finally(() => {
      this.#renewal = null;
    });
    return this.#renewal;
  }

  /** The API refused this token, for example after a change of its keys. */
  reject(accessToken: string): void {
    if (this.#tokens?.accessToken === accessToken) this.#tokens.expiresAt = 0;
  }

  async #renew(): Promise<string> {
    const refreshToken = this.#tokens?.refreshToken;
    if (refreshToken) {
      try {
        const tokens = await refresh(
          await this.#discover(),
          this.config,
          refreshToken,
        );
        this.#tokens = { ...tokens, idToken: this.#tokens?.idToken ?? null };
        return tokens.accessToken;
      } catch (error) {
        // Without a connection the token may still be good later.
        if (!(error instanceof SignInError)) throw error;
        if (this.#tokens) this.#tokens.refreshToken = null;
      }
    }
    this.onExpired(true);
    return new Promise((resolve) => this.#waiting.push({ resolve }));
  }

  /**
   * Opens a window for a new sign-in and waits for its answer. Work that waits
   * continues only for the same person. For another one the page starts again.
   */
  async signInAgain({
    mfa,
    isSamePerson,
  }: {
    mfa: boolean;
    isSamePerson: (accessToken: string) => Promise<boolean>;
  }): Promise<void> {
    // Before any wait, because browsers open windows only for a click.
    const popup = window.open('', '_blank', 'popup,width=480,height=720');
    if (!popup) throw new SignInError('popup');
    const provider = await this.#discover();
    const { url, pending } = await createSignIn(provider, this.config, { mfa });
    const answer = new Promise<URLSearchParams>((resolve) => {
      const channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ({ data }) => {
        const received = new URLSearchParams(String(data));
        // Another tab may be waiting for its own window.
        if (received.get('state') !== pending.state) return;
        channel.close();
        resolve(received);
      };
    });
    popup.location.href = url;
    const tokens = await redeem(provider, this.config, pending, await answer);
    if (!(await isSamePerson(tokens.accessToken))) {
      location.assign('/');
      return;
    }
    this.#tokens = tokens;
    this.onExpired(false);
    for (const { resolve } of this.#waiting) resolve(tokens.accessToken);
    this.#waiting = [];
  }

  /** Leaves the page. */
  async signOut(): Promise<void> {
    const idToken = this.#tokens?.idToken ?? null;
    this.#tokens = null;
    sessionStorage.removeItem(ACTIVE_KEY);
    const provider = await this.#discover().catch(() => null);
    location.assign(
      provider ? signOutUrl(provider, this.config, idToken) : '/',
    );
  }

  #discover(): Promise<Provider> {
    this.#provider ??= discover(this.config.issuer).catch((error: unknown) => {
      this.#provider = null;
      throw error;
    });
    return this.#provider;
  }
}
