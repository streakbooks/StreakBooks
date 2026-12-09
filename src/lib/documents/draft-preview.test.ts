import { describe, expect, it } from "vitest";
import { decodeDraftPreview, draftPreviewType } from "./draft-preview";

describe("draft preview MIME allowlist", () => {
  const file = (fileName: string, contentType: string) => ({
    fileName,
    contentType,
    contentBase64: "",
    sizeBytes: 0,
  });

  it("permits PDFs and raster images with matching types", () => {
    expect(draftPreviewType(file("invoice.PDF", "application/pdf"))).toBe("application/pdf");
    expect(draftPreviewType(file("receipt.PNG", "image/png"))).toBe("image/png");
    expect(draftPreviewType(file("bill.pdf", "application/octet-stream"))).toBe("application/pdf");
  });

  it("refuses SVG, HTML, scripts, and mislabeled attachments", () => {
    expect(draftPreviewType(file("active.svg", "image/svg+xml"))).toBeNull();
    expect(draftPreviewType(file("active.html", "text/html"))).toBeNull();
    expect(draftPreviewType(file("invoice.pdf", "text/html"))).toBeNull();
    expect(draftPreviewType(file("invoice.png", "application/pdf"))).toBeNull();
  });
});

describe("draft preview byte validation", () => {
  const file = (raw: string, sizeBytes = raw.length) => ({
    fileName: "invoice.pdf",
    contentType: "application/pdf",
    contentBase64: btoa(raw),
    sizeBytes,
  });

  it("accepts a matching document header", () => {
    const raw = "%PDF-1.7\n";
    expect(decodeDraftPreview(file(raw), "application/pdf")).toEqual(
      new Uint8Array(Array.from(raw, (character) => character.charCodeAt(0))),
    );
  });

  it("rejects mismatched content and inconsistent or oversized payloads", () => {
    expect(() => decodeDraftPreview(file("<html>fake PDF</html>"), "application/pdf")).toThrow();
    expect(() => decodeDraftPreview(file("%PDF-1.7", 1), "application/pdf")).toThrow();
    expect(() =>
      decodeDraftPreview(file("%PDF-1.7", 21 * 1024 * 1024), "application/pdf"),
    ).toThrow();
    expect(() => decodeDraftPreview(file("%PDF-1.7"), "image/png")).toThrow();
  });
});
