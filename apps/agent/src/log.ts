/** Diagnostics without notice text, media names or credentials. */
export type Log = (
  event: string,
  details?: Record<string, string | number | null>,
) => void;

/** One JSON object on each line of standard output, for the system journal. */
export const consoleLog: Log = (event, details = {}) => {
  console.log(JSON.stringify({ event, ...details }));
};

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
