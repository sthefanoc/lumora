/** RFC 4180. Every value is quoted, and a formula cannot run in a sheet. */
export function toCsv<Column extends string>(
  columns: readonly Column[],
  rows: readonly Readonly<Record<Column, string | null>>[],
): string {
  const quote = (value: string | null) => {
    const text = value ?? '';
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [
    columns.map(quote),
    ...rows.map((row) => columns.map((column) => quote(row[column]))),
  ]
    .map((cells) => `${cells.join(',')}\r\n`)
    .join('');
}
