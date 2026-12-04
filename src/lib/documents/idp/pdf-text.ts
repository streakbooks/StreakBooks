/** PDF.js text items carry coordinates in their transform matrix. */
type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};

/** Keep text-layer lines and reading order instead of flattening a whole PDF into one string. */
export function pdfTextItemsToLines(items: Array<unknown>): string[] {
  const positioned = items
    .flatMap((item) => {
      if (!item || typeof item !== "object" || !("str" in item) || typeof item.str !== "string")
        return [];
      const textItem = item as PdfTextItem;
      const x = textItem.transform?.[4];
      const y = textItem.transform?.[5];
      if (!textItem.str.trim() || typeof x !== "number" || typeof y !== "number") return [];
      return [
        {
          text: textItem.str,
          x,
          y,
          height: textItem.height,
        },
      ];
    })
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: Array<{ y: number; height: number; items: typeof positioned }> = [];
  for (const item of positioned) {
    const tolerance = Math.max(2, item.height * 0.45);
    const row = rows.find(
      (candidate) => Math.abs(candidate.y - item.y) <= Math.max(tolerance, candidate.height * 0.45),
    );
    if (row) {
      row.items.push(item);
      row.height = Math.max(row.height, item.height);
    } else {
      rows.push({ y: item.y, height: item.height, items: [item] });
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

export function isPdfTextPage(lines: string[]): boolean {
  return lines.join(" ").replace(/\s/g, "").length >= 12;
}
