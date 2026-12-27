import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

/**
 * Configuration file of an installed player. It selects data, never behavior:
 * clocks, disk and schedule are fixed in the code, and an unknown field is an
 * error.
 */
const configSchema = z.strictObject({
  /** Holds the database and the media. Only the agent may write to it. */
  dataDirectory: z.string().min(1),
  /** Built renderer. */
  rendererDirectory: z.string().min(1),
  port: z.int().min(1).max(65_535),
  bindingId: z.uuid(),
  /** Build time of the software release. */
  buildTime: z.iso.datetime(),
  /** Ed25519 public keys of the release, as JWK members. */
  manifestKeys: z
    .array(
      z.strictObject({
        kid: z.string().min(1),
        kty: z.literal('OKP'),
        crv: z.literal('Ed25519'),
        x: z.string().regex(/^[\w-]{43}$/, 'Expected a 32-byte key'),
      }),
    )
    .min(1)
    .refine(
      (keys) => new Set(keys.map(({ kid }) => kid)).size === keys.length,
      'Key IDs must be unique',
    ),
});

export type Config = z.infer<typeof configSchema>;

/** Relative directories start from the directory of the file. */
export function readConfig(path: string): Config {
  const config = configSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const base = dirname(resolve(path));
  return {
    ...config,
    dataDirectory: resolve(base, config.dataDirectory),
    rendererDirectory: resolve(base, config.rendererDirectory),
  };
}
