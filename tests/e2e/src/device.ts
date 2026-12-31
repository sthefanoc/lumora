import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { manifestPayloadSchema, type ManifestPayload } from '@lumora/contracts';
import { evaluateSchedule } from '@lumora/schedule';
import {
  deviceAuthenticationMessage,
  keyFingerprint,
  rawPublicKey,
} from '@lumora/signing';
import type { FakeAgent } from '../../../apps/renderer/browser/fake-agent.ts';
import { Client, stackInfo, type Tenant } from './client.ts';
import { AUDIENCE } from './stack.ts';

/**
 * A SIMULATED device: a client of the device API in place of the player agent.
 * It claims a code, verifies the signed manifest and downloads its media. It
 * has no storage, clock check or lease, which the tests of the agent cover.
 */
export class SimulatedDevice {
  readonly #keys = generateKeyPairSync('ed25519');
  readonly #publicKey = rawPublicKey(this.#keys.publicKey);
  #client = new Client(null);
  #bindingId = '';
  readonly files = new Map<string, { type: string; content: Buffer }>();
  manifest: ManifestPayload | null = null;

  get fingerprint(): string {
    return keyFingerprint(this.#publicKey);
  }

  async claim(code: string): Promise<void> {
    const { bindingId } = await this.#client.json<{ bindingId: string }>(
      'POST',
      '/devices/claim',
      { code, publicKey: this.#publicKey.toString('base64url') },
    );
    this.#bindingId = bindingId;
  }

  /** Pairs through the API, for tests that are not about pairing. */
  async pair({ administrator }: Tenant, screenId: string): Promise<void> {
    const { code } = await administrator.json<{ code: string }>(
      'POST',
      `/screens/${screenId}/pairings`,
      {},
    );
    await this.claim(code);
    await administrator.fetch('POST', `/bindings/${this.#bindingId}/confirm`, {
      fingerprint: this.fingerprint,
    });
    await this.connect();
  }

  async connect(): Promise<void> {
    const bindingId = this.#bindingId;
    const challenge = await this.#client.json<{
      nonce: string;
      expiresAt: string;
    }>('POST', '/devices/challenges', { bindingId });
    const message = deviceAuthenticationMessage({
      audience: AUDIENCE,
      bindingId,
      ...challenge,
    });
    const { accessToken } = await this.#client.json<{ accessToken: string }>(
      'POST',
      '/devices/tokens',
      {
        bindingId,
        nonce: challenge.nonce,
        signature: sign(null, message, this.#keys.privateKey).toString(
          'base64url',
        ),
      },
    );
    this.#client = new Client(accessToken);
  }

  /** Waits for a manifest that fits, then downloads its media. */
  async synchronize(
    isExpected: (manifest: ManifestPayload) => boolean,
  ): Promise<ManifestPayload> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const manifest = await this.#read();
      if (manifest && isExpected(manifest)) {
        for (const { digest, mimeType } of manifest.assets) {
          if (this.files.has(digest)) continue;
          const { url } = await this.#client.json<{ url: string }>(
            'GET',
            `/device/assets/${digest}`,
          );
          const answer = await fetch(url);
          const content = Buffer.from(await answer.arrayBuffer());
          const actual = createHash('sha256').update(content).digest('hex');
          if (actual !== digest) throw new Error('Wrong digest');
          this.files.set(digest, { type: mimeType, content });
        }
        this.manifest = manifest;
        return manifest;
      }
      await delay(250);
    }
    throw new Error('The expected manifest did not arrive');
  }

  async #read(): Promise<ManifestPayload | null> {
    let answer: Response;
    try {
      answer = await this.#client.fetch('GET', '/device/manifest');
    } catch (error) {
      if (String(error).includes('manifest_not_available')) return null;
      throw error;
    }
    const [header = '', payload = '', signature = ''] = (
      await answer.text()
    ).split('.');
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: stackInfo().manifestKey.x },
      format: 'jwk',
    });
    const isValid = verify(
      null,
      Buffer.from(`${header}.${payload}`),
      key,
      Buffer.from(signature, 'base64url'),
    );
    if (!isValid) throw new Error('Invalid signature');
    return manifestPayloadSchema.parse(
      JSON.parse(Buffer.from(payload, 'base64url').toString()),
    );
  }

  /** Reports the given manifest as active, like a player after the switch. */
  async heartbeat(active: ManifestPayload | null): Promise<void> {
    const now = new Date().toISOString();
    const generation = active?.generation ?? 0;
    await this.#client.fetch('POST', '/device/heartbeat', {
      sentAt: now,
      clock: { trusted: true, source: 'synchronized' },
      softwareVersion: 'simulated',
      supportedSchemas: [1],
      active: active && { generation, activatedAt: now },
      stagedGeneration: null,
      highestAcceptedGeneration: generation,
      renderer: { lastProgressAt: now },
      disk: { totalBytes: 64_000_000_000, freeBytes: 40_000_000_000 },
      temperatureCelsius: null,
      events: { queued: 0, lost: null },
      errors: [],
    });
  }

  /**
   * Shows the state of an instant in the real renderer. The schedule engine is
   * the one of the player.
   */
  show(agent: FakeAgent, instant: number): void {
    if (!this.manifest) throw new Error('Synchronize first');
    for (const [digest, file] of this.files) agent.media.set(digest, file);
    const { state } = evaluateSchedule(this.manifest, instant, {
      open: null,
      after: null,
      nextPlayId: crypto.randomUUID(),
    });
    agent.send(state);
  }
}
