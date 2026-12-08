/**
 * Best-effort PDF page count without a PDF library, for enforcing provider page limits before a
 * document leaves the server. Reads the page tree's /Count (also inside compressed object streams)
 * and falls back to counting /Type /Page objects. Returns null when the count cannot be determined;
 * callers decide how to treat an unknown count. Never throws on malformed input.
 */
import { inflateSync } from "node:zlib";

const MAX_STREAMS = 200;
const MAX_INFLATED_BYTES = 4 * 1024 * 1024;

function decodedTexts(bytes: Uint8Array): string[] {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = raw.toString("latin1");
  const texts = [text];
  let inflatedTotal = 0;
  let streams = 0;
  const pattern = /stream\r?\n/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (++streams > MAX_STREAMS || inflatedTotal >= MAX_INFLATED_BYTES) break;
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    // Only compressed streams can hide object streams; skip images and other large binaries.
    const header = text.slice(Math.max(0, match.index - 400), match.index);
    if (!/\/FlateDecode/.test(header) || /\/Subtype\s*\/Image/.test(header)) continue;
    try {
      const inflated = inflateSync(raw.subarray(start, end), {
        maxOutputLength: MAX_INFLATED_BYTES - inflatedTotal,
      });
      inflatedTotal += inflated.byteLength;
      texts.push(inflated.toString("latin1"));
    } catch {
      // Not deflate data (or over the budget): ignore this stream.
    }
    pattern.lastIndex = end;
  }
  return texts;
}

export function countPdfPages(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 5) return null;
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return null;
  let treeCount = 0;
  let pageObjects = 0;
  for (const text of decodedTexts(bytes)) {
    for (const match of text.matchAll(/\/Type\s*\/Pages(?![A-Za-z])/g)) {
      const open = text.lastIndexOf("<<", match.index);
      const close = text.indexOf(">>", match.index);
      if (open < 0 || close < 0) continue;
      const count = /\/Count\s+(\d{1,6})(?!\d)/.exec(text.slice(open, close));
      if (count) treeCount = Math.max(treeCount, Number(count[1]));
    }
    pageObjects += [...text.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)].length;
  }
  if (treeCount > 0) return treeCount;
  return pageObjects > 0 ? pageObjects : null;
}
