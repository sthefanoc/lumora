import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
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
  const dataDirectory = resolve(base, config.dataDirectory);
  const rendererDirectory = resolve(base, config.rendererDirectory);
  // Every file in the renderer directory is served to the page.
  if (
    contains(rendererDirectory, dataDirectory) ||
    contains(dataDirectory, rendererDirectory) ||
    contains(rendererDirectory, resolve(path))
  ) {
    throw new Error(
      'The renderer directory must be separate from the data directory and the configuration',
    );
  }
  return { ...config, dataDirectory, rendererDirectory };
}

/** Whether the directory is or holds the path, after symbolic links. */
function contains(directory: string, path: string): boolean {
  const way = relative(realPath(directory), realPath(path));
  return way !== '..' && !way.startsWith(`..${sep}`);
}

/** Also resolves a path whose last parts do not exist yet. */
function realPath(path: string): string {
  return existsSync(path)
    ? realpathSync(path)
    : join(realPath(dirname(path)), basename(path));
}
