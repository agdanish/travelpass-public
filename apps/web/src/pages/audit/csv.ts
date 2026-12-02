/** One CSV cell: quoted when it needs to be, and defused when a spreadsheet would run it as a formula (a leading = + - @ tab or CR). */
export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** A CSV file as text: UTF-8 with a byte-order mark (so a spreadsheet opens Korean text correctly), CRLF line ends. */
export const csv = (head: string[], rows: unknown[][]): string =>
  `\uFEFF${[head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
