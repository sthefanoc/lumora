import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * What the agent process tells the kiosk supervisor, through a file in /run.
 * The two run as different users and share nothing else. All times come from
 * the monotonic clock of the kernel, which is the same in both processes.
 */
const statusSchema = z.strictObject({
  pid: z.int().positive(),
  /** Written every second, so an old value means that the agent hangs. */
  aliveAtMs: z.number(),
  /** Latest accepted report from an animation frame of the page. */
  progressAtMs: z.number().nullable(),
  /** Since when no page is connected, or null while one is. */
  disconnectedAtMs: z.number().nullable(),
});

export type AgentStatus = z.infer<typeof statusSchema>;

export const monotonicMs = (): number =>
  Math.round(Number(process.hrtime.bigint()) / 1e6);

/** The rename keeps a reader from seeing half a file. */
export function writeStatus(path: string, status: AgentStatus): void {
  writeFileSync(`${path}.new`, JSON.stringify(status));
  renameSync(`${path}.new`, path);
}

/** Null when the agent does not run or its file cannot be used. */
export function readStatus(path: string): AgentStatus | null {
  try {
    return statusSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}
