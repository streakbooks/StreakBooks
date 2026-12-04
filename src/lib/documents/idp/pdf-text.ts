import type { Region } from "./types";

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
  return groupTextItems(positionPdfTextItems(items))
    .map((row) =>
      row.items
        .map((item) => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

export function pdfTextItemsToOcrLines(
  items: Array<unknown>,
  page: number,
  toViewportRect: (rect: [number, number, number, number]) => [number, number, number, number],
): Array<{ text: string; region?: Region }> {
  return groupTextItems(positionPdfTextItems(items)).flatMap((row) => {
    const text = row.items
      .map((item) => item.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return [];
    const bounds = row.items.map((item) => {
      const [left, top, right, bottom] = toViewportRect([
        item.x,
        item.y,
        item.x + item.width,
        item.y + item.height,
      ]);
      return {
        left: Math.min(left, right),
        top: Math.min(top, bottom),
        right: Math.max(left, right),
        bottom: Math.max(top, bottom),
      };
    });
    const left = Math.min(...bounds.map((box) => box.left));
    const top = Math.min(...bounds.map((box) => box.top));
    const right = Math.max(...bounds.map((box) => box.right));
    const bottom = Math.max(...bounds.map((box) => box.bottom));
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top)
      return [{ text }];
    return [
      {
        text,
        region: {
          page,
          polygon: [
            { x: left, y: top },
            { x: right, y: top },
            { x: right, y: bottom },
            { x: left, y: bottom },
          ],
        },
      },
    ];
  });
}

function positionPdfTextItems(items: Array<unknown>) {
  return items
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
          width: textItem.width,
          height: textItem.height,
        },
      ];
    })
    .sort((a, b) => b.y - a.y || a.x - b.x);
}

function groupTextItems<
  T extends { text: string; x: number; y: number; width: number; height: number },
>(positioned: T[]) {
  const rows: Array<{ y: number; height: number; items: T[] }> = [];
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
    .map((row) => ({ ...row, items: row.items.sort((a, b) => a.x - b.x) }));
}

export function isPdfTextPage(lines: string[]): boolean {
  return lines.join(" ").replace(/\s/g, "").length >= 12;
}
