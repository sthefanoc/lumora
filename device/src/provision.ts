import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readConfig } from '@lumora/agent/src/config.ts';
import { z } from 'zod';

/** Clockwise degrees that turn the landscape signal upright on the panel. */
const rotationSchema = z.union([z.literal(90), z.literal(270)]);
export const DEFAULT_ROTATION = 90;

export const kioskConfigSchema = z.strictObject({ rotation: rotationSchema });

/** The only values that differ between devices. The operator supplies them. */
export const deviceSchema = z.strictObject({
  /** Either a fixed binding or the service that gives one out. */
  bindingId: z.uuid().optional(),
  service: z.unknown().optional(),
  rotation: rotationSchema.default(DEFAULT_ROTATION),
});

/** The release part of the agent configuration, fixed in the image. */
const releaseSchema = z.looseObject({
  version: z.string(),
  buildTime: z.string(),
  manifestKeys: z.array(z.unknown()),
});

export interface ProvisionPaths {
  release: string;
  device: string;
  renderer: string;
  data: string;
  agentConfig: string;
  kioskConfig: string;
}

/**
 * Writes the configuration of the services from the release and the values on
 * the boot partition. An invalid input changes nothing, so a working player
 * keeps its configuration.
 */
export function provision(paths: ProvisionPaths, port: number): void {
  const release = releaseSchema.parse(readJson(paths.release));
  const { bindingId, service, rotation } = deviceSchema.parse(
    readJson(paths.device),
  );
  const agent = {
    dataDirectory: paths.data,
    rendererDirectory: paths.renderer,
    port,
    bindingId,
    service,
    softwareVersion: release.version,
    buildTime: release.buildTime,
    manifestKeys: release.manifestKeys,
  };
  // The agent has the last word on its own file.
  const directory = dirname(paths.agentConfig);
  mkdirSync(directory, { recursive: true });
  const draft = mkdtempSync(join(directory, '.draft-'));
  try {
    const path = join(draft, basename(paths.agentConfig));
    writeFileSync(path, JSON.stringify(agent));
    readConfig(path);
  } finally {
    rmSync(draft, { recursive: true });
  }
  writeConfig(paths.agentConfig, agent);
  writeConfig(paths.kioskConfig, { rotation });
}

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, 'utf8'));

function writeConfig(path: string, value: object): void {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  try {
    // Most starts change nothing and should not write to the card.
    if (readFileSync(path, 'utf8') === content) return;
  } catch {
    // There is no file yet.
  }
  writeFileSync(`${path}.new`, content, { flush: true, mode: 0o644 });
  renameSync(`${path}.new`, path);
}
