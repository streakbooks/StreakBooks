/** Spreadsheet pastes use TSV and newlines. A comma in an amount is not a delimiter. */
export function parseNumericGridClipboard(text: string): string[][] | null {
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "");
  if (!normalized.includes("\t") && !normalized.includes("\n")) return null;
  if (normalized.length > 65536) throw new Error("Spreadsheet paste is too large.");
  const rows = normalized.split("\n");
  if (rows.length > 200) throw new Error("Paste at most 200 spreadsheet rows at a time.");
  return rows.map((row) => row.split("\t").map((cell) => cell.trim()));
}
