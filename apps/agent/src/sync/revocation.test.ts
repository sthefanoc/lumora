import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { displayStateSchema } from '@lumora/contracts';
import { expect, it, onTestFinished } from 'vitest';
import { activateManifest } from '../activate.ts';
import type { Config } from '../config.ts';
import { Journal } from '../journal.ts';
import {
  BINDING,
  fixturePayload,
  manifestWith,
  mediaItem,
  memorySource,
  MINUTE,
  openTestContent,
  START,
  syntheticAsset,
  temporaryDirectory,
  testKey,
} from '../testing/support.ts';
import { pair, readIdentity, writeIdentity } from './identity.ts';

/**
 * A revocation on a real agent process that is killed after every removal. The
 * faults of the disk are simulated (see `disk-faults.ts`).
 */

const child = fileURLToPath(
  new URL('../testing/revocation-child.ts', import.meta.url),
);
const NOW = START + MINUTE;
const expiresAt = new Date(NOW).toISOString();

interface Entry {
  event: string;
  path?: string;
  port?: number;
}

/** A paired device that plays, with a file and an event for upload. */
async function setUp() {
  const root = temporaryDirectory();
  const device = join(root, 'device');
  mkdirSync(join(root, 'renderer'));
  writeFileSync(join(root, 'renderer', 'index.html'), '<!doctype html>');
  const requests: string[] = [];
  let isOnline = true;
  const service = createServer((request, response) => {
    if (!isOnline) {
      request.socket.destroy();
      return;
    }
    requests.push(request.url!);
    const isToken = request.url === '/v1/devices/tokens';
    response.writeHead(isToken ? 401 : 200);
    response.end(
      JSON.stringify(
        isToken
          ? { code: 'binding_revoked' }
          : { nonce: 'a'.repeat(43), expiresAt },
      ),
    );
  });
  await new Promise<void>((ready) => service.listen(0, '127.0.0.1', ready));
  onTestFinished(() => {
    service.close();
    service.closeAllConnections();
  });
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;

  await pair(device, { url, audience: 'test' }, 'code', () =>
    Promise.resolve(Response.json({ bindingId: BINDING, expiresAt })),
  );
  writeIdentity(device, { ...readIdentity(device)!, state: 'current' });
  const file = syntheticAsset('file');
  const notice = fixturePayload().items.find(({ kind }) => kind === 'notice')!;
  const content = openTestContent(device);
  await activateManifest(
    content,
    manifestWith({
      assets: [file.asset],
      items: [notice, mediaItem(file.asset, 0)],
    }),
    memorySource(file),
    NOW,
  );
  new Journal(content.store).finish({
    eventId: BINDING,
    bindingId: BINDING,
    revisionId: BINDING,
    startedMs: START,
    playedMs: 1,
    outcome: 'completed',
  });
  content.store.close();

  const config = (dataDirectory: string): Config => ({
    dataDirectory,
    rendererDirectory: join(root, 'renderer'),
    port: 0,
    service: { url, audience: 'test' },
    softwareVersion: 'test',
    buildTime: '2027-01-01T00:00:00Z',
    manifestKeys: [{ ...testKey, kty: 'OKP', crv: 'Ed25519' }],
  });
  let copies = 0;
  return {
    requests,
    goOffline: () => (isOnline = false),
    goOnline: () => (isOnline = true),
    copy() {
      copies += 1;
      const data = join(root, `copy-${copies}`);
      cpSync(device, data, { recursive: true });
      return data;
    },
    run(data: string, fault = 'none', stop = 0) {
      const process = spawn('node', [
        child,
        JSON.stringify(config(data)),
        String(NOW),
        fault,
        String(stop),
      ]);
      const log: Entry[] = [];
      let text = '';
      let errors = '';
      process.stdout.on('data', (chunk: Buffer) => {
        const lines = (text + chunk.toString()).split('\n');
        text = lines.pop()!;
        for (const line of lines) log.push(JSON.parse(line) as Entry);
      });
      process.stderr.on(
        'data',
        (chunk: Buffer) => (errors += chunk.toString()),
      );
      const ended = new Promise<string | number | null>((resolve) => {
        process.on('close', (code, signal) => {
          resolve(signal ?? code);
        });
      });
      const end = () => {
        process.kill('SIGKILL');
        return ended;
      };
      onTestFinished(async () => {
        await end();
      });
      const has = (event: string) => log.some((entry) => entry.event === event);
      return {
        log,
        ended,
        end,
        has,
        until: (event: string) =>
          expect
            .poll(() => has(event), { timeout: 10_000, message: errors })
            .toBe(true),
        /** The first states that a page gets. */
        async states(count: number) {
          await expect
            .poll(() => has('listening'), { timeout: 10_000 })
            .toBe(true);
          const { port } = log.find(({ event }) => event === 'listening')!;
          const response = await fetch(`http://127.0.0.1:${port}/v1/state`);
          const states = [];
          let rest = '';
          for await (const part of response.body!.pipeThrough(
            new TextDecoderStream(),
          )) {
            const events = (rest + part).split('\n\n');
            rest = events.pop()!;
            for (const event of events) {
              states.push(displayStateSchema.parse(JSON.parse(event.slice(6))));
            }
            if (states.length >= count) break;
          }
          return states.map(({ mode }) => mode);
        },
      };
    },
  };
}

it('shows the prepared content without a revocation', async () => {
  const device = await setUp();
  device.goOffline();
  const agent = device.run(device.copy());
  expect(new Set(await agent.states(2))).toContain('normal');
}, 30_000);

it.each(['none', 'full'])(
  'stays removed after a kill at any step, disk fault: %s',
  async (fault) => {
    const device = await setUp();
    const whole = device.copy();
    const complete = device.run(whole, fault);
    await complete.until('content-removed');
    expect(readdirSync(whole)).toEqual([]);
    expect(await complete.states(2)).toEqual(['slate', 'slate']);
    await complete.end();
    const steps = complete.log.filter(({ event }) => event === 'removed');
    // The identity goes first. From then on nothing can bring content back.
    expect(steps[0]?.path).toBe(join(whole, 'identity.json'));
    expect(steps.length).toBeGreaterThan(5);

    for (let step = 1; step <= steps.length; step += 1) {
      const data = device.copy();
      device.goOnline();
      expect(await device.run(data, fault, step).ended).toBe('SIGKILL');
      device.goOffline();
      const restarted = device.run(data);
      expect(await restarted.states(2), `step ${step}`).toEqual([
        'slate',
        'slate',
      ]);
      await expect
        .poll(() => readdirSync(data), { message: `step ${step}` })
        .toEqual([]);
      expect(restarted.has('set-selected')).toBe(false);
      await restarted.end();
    }
  },
  120_000,
);

it('keeps the slate while a read-only disk refuses the removal', async () => {
  const device = await setUp();
  const agent = device.run(device.copy(), 'read-only');
  await agent.until('identity-not-removed');
  const slates = (count: number) => Array<string>(count).fill('slate');
  expect(await agent.states(2)).toEqual(slates(2));
  const count = device.requests.length;
  expect(await agent.states(4)).toEqual(slates(4));
  // It does not ask the service again and again.
  expect(device.requests.length).toBe(count);
}, 30_000);

it('removes what is left before a new pairing', async () => {
  const device = await setUp();
  const data = device.copy();
  await device.run(data, 'none', 1).ended;
  expect(readdirSync(data)).toContain('agent.db');
  await pair(data, { url: 'http://127.0.0.1', audience: 'test' }, 'code', () =>
    Promise.resolve(Response.json({ bindingId: BINDING, expiresAt })),
  );
  expect(readdirSync(data)).toEqual(['identity.json']);
}, 30_000);
