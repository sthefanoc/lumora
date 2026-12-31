import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { provision, type ProvisionPaths } from './provision.ts';

const bindingId = 'ba1f68be-516c-4b9f-9de5-e6e52cc646e2';
const release = {
  version: 'test',
  buildTime: '2027-03-01T00:00:00Z',
  manifestKeys: [{ kid: 'lab', kty: 'OKP', crv: 'Ed25519', x: 'A'.repeat(43) }],
};

let paths: ProvisionPaths;
const write = (path: string, value: unknown) => {
  writeFileSync(path, JSON.stringify(value));
};
const read = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'lumora-provision-'));
  onTestFinished(() => {
    rmSync(root, { recursive: true });
  });
  paths = {
    release: join(root, 'release.json'),
    device: join(root, 'device.json'),
    renderer: join(root, 'renderer'),
    data: join(root, 'data'),
    agentConfig: join(root, 'etc/agent.json'),
    kioskConfig: join(root, 'etc/kiosk.json'),
  };
  write(paths.release, release);
});

describe('provision', () => {
  it('combines the release with the values of the device', () => {
    write(paths.device, { bindingId, rotation: 270 });
    provision(paths, 8080);
    expect(read(paths.agentConfig)).toEqual({
      dataDirectory: paths.data,
      rendererDirectory: paths.renderer,
      port: 8080,
      bindingId,
      softwareVersion: release.version,
      buildTime: release.buildTime,
      manifestKeys: release.manifestKeys,
    });
    expect(read(paths.kioskConfig)).toEqual({ rotation: 270 });
  });

  it('accepts a service instead of a binding', () => {
    const service = { url: 'https://api.example.com', audience: 'lumora-api' };
    write(paths.device, { service });
    provision(paths, 8080);
    const config = read(paths.agentConfig);
    expect(config).toMatchObject({ service });
    expect(config).not.toHaveProperty('bindingId');
  });

  it('writes nothing without values for the device', () => {
    expect(() => {
      provision(paths, 8080);
    }).toThrow();
    expect(existsSync(paths.agentConfig)).toBe(false);
  });

  it.each([
    { bindingId: 'not-a-uuid' },
    { bindingId, rotation: 45 },
    { bindingId, manifestKeys: [] },
    { rotation: 90 },
    { service: { url: 'http://api.example.com', audience: 'lumora-api' } },
    {
      bindingId,
      service: { url: 'https://api.example.com', audience: 'lumora-api' },
    },
  ])('keeps the previous configuration for %j', (device) => {
    write(paths.device, { bindingId });
    provision(paths, 8080);
    const before = read(paths.agentConfig);
    write(paths.device, device);
    expect(() => {
      provision(paths, 8080);
    }).toThrow();
    expect(read(paths.agentConfig)).toEqual(before);
  });

  it('rejects a release that the agent would reject', () => {
    write(paths.release, { ...release, manifestKeys: [] });
    write(paths.device, { bindingId });
    expect(() => {
      provision(paths, 8080);
    }).toThrow();
    expect(existsSync(paths.agentConfig)).toBe(false);
  });
});
