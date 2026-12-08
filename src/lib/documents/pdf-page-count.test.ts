import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { countPdfPages } from "./pdf-page-count.server";

const enc = (text: string) => new TextEncoder().encode(text);

describe("PDF page count for provider limits", () => {
  it("reads the page tree count of a plain PDF", () => {
    expect(
      countPdfPages(
        enc(
          "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
            "2 0 obj << /Kids [3 0 R 4 0 R] /Type /Pages /Count 2 >> endobj\n" +
            "3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n4 0 obj << /Type /Page /Parent 2 0 R >> endobj\n%%EOF",
        ),
      ),
    ).toBe(2);
  });

  it("finds the page tree inside compressed object streams", () => {
    const objects = deflateSync(
      Buffer.from("<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>", "latin1"),
    );
    const head = Buffer.from(
      "%PDF-1.7\n9 0 obj << /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 >>\nstream\n",
      "latin1",
    );
    const tail = Buffer.from("\nendstream endobj\n%%EOF", "latin1");
    expect(countPdfPages(new Uint8Array(Buffer.concat([head, objects, tail])))).toBe(5);
  });

  it("falls back to counting page objects and returns null when unknown", () => {
    expect(
      countPdfPages(enc("%PDF-1.4\n<< /Type /Page >> << /Type /Page >> << /Type /Page >>")),
    ).toBe(3);
    expect(countPdfPages(enc("%PDF-1.4\nno page objects"))).toBeNull();
    expect(countPdfPages(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBeNull();
    expect(countPdfPages(new Uint8Array())).toBeNull();
  });
});
