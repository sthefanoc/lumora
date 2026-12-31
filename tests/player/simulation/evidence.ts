import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Locale } from '@lumora/contracts';

const directory = fileURLToPath(new URL('../test-results/', import.meta.url));

/** Results of a simulated run. They never close a hardware gate. */
export function record(name: string, locale: Locale, result: object): void {
  const entry = {
    evidence: 'SIMULATED on Linux',
    case: name,
    locale,
    ...result,
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    `${directory}simulated-${name}-${locale}.json`,
    `${JSON.stringify(entry, null, 2)}\n`,
  );
  console.log(JSON.stringify(entry));
}
