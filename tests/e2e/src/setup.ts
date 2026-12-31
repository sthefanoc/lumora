import { Stack } from './stack.ts';

export const INFO_VARIABLE = 'LUMORA_E2E_STACK';

/** Playwright starts its test processes afterwards, with this environment. */
export default async function setup(): Promise<() => Promise<void>> {
  const stack = new Stack();
  try {
    process.env[INFO_VARIABLE] = JSON.stringify(await stack.start());
  } catch (error) {
    await stack.stop();
    throw error;
  }
  return () => stack.stop();
}
