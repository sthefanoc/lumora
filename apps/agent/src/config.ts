import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { heartbeatSchema } from '@lumora/contracts';
import { z } from 'zod';

const isLoopback = (url: URL) =>
  ['localhost', '127.0.0.1'].includes(url.hostname);

/**
 * Configuration file of an installed player. It selects data, never behavior:
 * clocks, disk and schedule are fixed in the code, and an unknown field is an
 * error.
 */
const configSchema = z
  .strictObject({
    /** Holds the database and the media. Only the agent may write to it. */
    dataDirectory: z.string().min(1),
    /** Built renderer. */
    rendererDirectory: z.string().min(1),
    port: z.int().min(1).max(65_535),
    /** Only without a service. Otherwise the binding comes from the pairing. */
    bindingId: z.uuid().optional(),
    service: z
      .strictObject({
        /** Origin of the API, such as `https://api.example.com`. */
        url: z.url().refine((value) => {
          const url = new URL(value);
          return (
            url.origin === value &&
            (url.protocol === 'https:' ||
              (url.protocol === 'http:' && isLoopback(url)))
          );
        }, 'Expected an https origin'),
        /** Part of each signature, so another service cannot use it. */
        audience: z.string().min(1).max(200).regex(/^\S+$/),
      })
      .optional(),
    softwareVersion: heartbeatSchema.shape.softwareVersion,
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
  })
  .refine(
    ({ bindingId, service }) =>
      (bindingId === undefined) !== (service === undefined),
    'Expected either bindingId or service',
  );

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
