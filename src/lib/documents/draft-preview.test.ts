import { describe, expect, it } from "vitest";
import { draftPreviewType } from "./draft-preview";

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
