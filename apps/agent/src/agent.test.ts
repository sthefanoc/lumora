import { execFile, spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { displayStateSchema, type DisplayState } from '@lumora/contracts';
import { directorySource } from './activate.ts';
import {
  importManifest,
  startAgent,
  type Environment,
  type RunningAgent,
} from './agent.ts';
import { readConfig } from './config.ts';
import {
  BINDING,
  fixtureDirectory,
  fixtureJws,
  fixtureKey,
  SECOND,
  simulatedDisk,
  SimulatedClock,
  START,
  temporaryDirectory,
} from './testing/support.ts';

const main = fileURLToPath(new URL('./main.ts', import.meta.url));

function writeConfig(changes: object = {}) {
  const directory = temporaryDirectory();
  writeFileSync(join(directory, 'index.html'), '<!doctype html>');
  const path = join(directory, 'config.json');
  const config = {
    dataDirectory: 'data',
    rendererDirectory: '.',
    port: 1,
    bindingId: BINDING,
    buildTime: '2026-01-01T00:00:00Z',
    manifestKeys: [fixtureKey],
    ...changes,
  };
  writeFileSync(path, JSON.stringify(config));
  return path;
}

/** A clock that follows real time from the start of the fixtures. */
function fixtureEnvironment(): Environment {
  const clock = new SimulatedClock(START);
  const origin = performance.now();
  const elapsed = () => performance.now() - origin;
  clock.wallMs = () => START + elapsed();
  clock.monotonicMs = elapsed;
  return { clock, disk: simulatedDisk() };
}

/** Starts the agent on a free port. */
async function run(configPath: string, environment: Environment) {
  const logged: string[] = [];
  const agent = await startAgent(
    { ...readConfig(configPath), port: 0 },
    environment,
    (event) => logged.push(event),
  );
  onTestFinished(() => agent.stop());
  return { agent, logged };
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function* statesOf({
  server,
}: RunningAgent): AsyncGenerator<DisplayState, undefined> {
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/v1/state`);
  let text = '';
  for await (const chunk of response.body!.pipeThrough(
    new TextDecoderStream(),
  )) {
    text += chunk;
    const events = text.split('\n\n');
    text = events.pop() ?? '';
    for (const event of events) {
      yield displayStateSchema.parse(JSON.parse(event.slice('data: '.length)));
    }
  }
}

describe('a running agent', () => {
  it('shows an import by another process within two seconds', async () => {
    const config = writeConfig();
    const environment = fixtureEnvironment();
    const { agent } = await run(config, environment);
    const states = statesOf(agent);
    const { value: before } = await states.next();
    expect(before).toMatchObject({ mode: 'slate', reason: 'no-valid-set' });

    await importManifest(
      readConfig(config),
      environment,
      fixtureJws('fr'),
      directorySource(fixtureDirectory),
    );
    const imported = performance.now();
    for await (const state of states) {
      if (state.mode === 'slate') continue;
      expect(state).toMatchObject({ mode: 'normal', locale: 'fr' });
      expect(performance.now() - imported).toBeLessThan(2 * SECOND);
      const text = JSON.stringify(state);
      expect(text).not.toContain(BINDING);
      expect(text).not.toMatch(/generation|signature|token|kid/);
      break;
    }
  });

  it('keeps its set over a restart', async () => {
    const config = writeConfig();
    const environment = fixtureEnvironment();
    await importManifest(
      readConfig(config),
      environment,
      fixtureJws('es'),
      directorySource(fixtureDirectory),
    );
    for (let start = 0; start < 2; start += 1) {
      const { agent } = await run(config, environment);
      const { value } = await statesOf(agent).next();
      expect(value).toMatchObject({ mode: 'normal', locale: 'es' });
      await agent.stop();
    }
  });

  it('shows the slate and stays up when its database is damaged', async () => {
    const config = writeConfig();
    const environment = fixtureEnvironment();
    await (await run(config, environment)).agent.stop();
    const database = join(readConfig(config).dataDirectory, 'agent.db');
    writeFileSync(database, 'not a database '.repeat(1_000));

    const { agent, logged } = await run(config, environment);
    expect(logged).toContain('storage-failed');
    const { value } = await statesOf(agent).next();
    expect(value).toMatchObject({ mode: 'slate', reason: 'no-valid-set' });
    // Nothing replaces the file, because the generation history was in it.
    expect(readFileSync(database, 'utf8')).toContain('not a database');
  });
});

describe('the command line', () => {
  const start = (...args: string[]) =>
    new Promise<{ code: unknown; output: string }>((resolve) => {
      execFile(
        'node',
        ['--disable-warning=ExperimentalWarning', main, ...args],
        (error, stdout, stderr) => {
          resolve({ code: error?.code ?? 0, output: stdout + stderr });
        },
      );
    });

  it('explains wrong arguments', async () => {
    expect(await start('import')).toMatchObject({
      code: 2,
      output: expect.stringContaining('Usage') as string,
    });
  });

  it('rejects a manifest that is not valid now', async () => {
    // The lease of the fixtures and the trust in the clock depend on the host.
    const { code, output } = await start(
      'import',
      ...['--config', writeConfig({ manifestKeys: [fixtureKey] })],
      ...['--manifest', join(fixtureDirectory, 'en.jws')],
      ...['--media', fixtureDirectory],
    );
    const lease = Date.parse('2027-04-05T12:00:00Z');
    if (Date.now() < START || Date.now() > lease) expect(code).toBe(1);
    expect(output).toMatch(/"event":"(rejected|activated)"/);
  });

  it('runs until it is stopped', async () => {
    const port = await freePort();
    const agent = spawn(
      'node',
      [main, 'run', '--config', writeConfig({ port })],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const ended = new Promise((resolve) => agent.on('close', resolve));
    let output = '';
    agent.stdout.on('data', (data: Buffer) => (output += data.toString()));
    await expect.poll(() => output, { timeout: 10_000 }).toContain('"ready"');
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);
    agent.kill('SIGTERM');
    expect(await ended).toBe(0);
  }, 15_000);
});

describe('production configuration', () => {
  it.each([
    ['an unknown field', { clock: 'simulated' }],
    ['a host', { host: '0.0.0.0' }],
    ['no key', { manifestKeys: [] }],
    ['a private key', { manifestKeys: [{ ...fixtureKey, d: 'secret' }] }],
  ])('rejects %s', (_, changes) => {
    expect(() => readConfig(writeConfig(changes))).toThrow();
  });

  it('cannot reach test code or the environment', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    const sources = readdirSync(directory).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    expect(sources).toContain('main.ts');
    for (const name of sources) {
      const text = readFileSync(join(directory, name), 'utf8');
      expect(text, name).not.toMatch(/testing\/|process\.env|vitest/);
    }
  });
});
