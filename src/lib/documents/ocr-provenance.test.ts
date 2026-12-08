import { describe, expect, it } from "vitest";
import { isAzureOcrEngine, localOcrEngineRecord, ocrProvenanceLabel } from "./ocr-provenance";

describe("OCR provenance identifiers", () => {
  it("accepts only known local engine identifiers and stores them sorted", () => {
    expect(
      localOcrEngineRecord([
        "streakbooks-local-tesseract-eng-deu",
        "streakbooks-local-pdfjs-text",
        "streakbooks-local-pdfjs-text",
      ]),
    ).toBe("streakbooks-local-pdfjs-text+streakbooks-local-tesseract-eng-deu");
    for (const bad of [
      [],
      ["prebuilt-invoice"],
      ["Invoice INV-9 total 10.00"],
      ["streakbooks-local-tesseract-ENG"],
      null,
    ])
      expect(() => localOcrEngineRecord(bad)).toThrow(/local OCR engine/);
  });

  it("labels local and Azure runs for the review screen", () => {
    expect(
      ocrProvenanceLabel({
        provider: "local",
        engine: "streakbooks-local-paddleocr-ppocrv5+streakbooks-local-tesseract-eng",
      }),
    ).toBe("Local OCR on this device (PaddleOCR PP-OCRv5, Tesseract (eng))");
    expect(ocrProvenanceLabel({ provider: "azure", engine: "prebuilt-invoice" })).toBe(
      "Azure Document Intelligence (prebuilt-invoice)",
    );
    expect(isAzureOcrEngine("prebuilt-layout")).toBe(true);
    expect(isAzureOcrEngine("streakbooks-local-pdfjs-text")).toBe(false);
  });
});
