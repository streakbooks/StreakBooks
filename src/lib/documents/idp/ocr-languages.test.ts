import { describe, expect, it } from "vitest";
import { localTesseractEngineId, resolveTesseractLanguages } from "./ocr-languages";

describe("local OCR language selection", () => {
  it("keeps English as the default and falls back for unsupported hints", () => {
    expect(resolveTesseractLanguages()).toBe("eng");
    expect(resolveTesseractLanguages(["unknown"])).toBe("eng");
    expect(resolveTesseractLanguages(["eng"])).toBe("eng");
  });

  it("combines a supported document language with English accounting terms", () => {
    expect(resolveTesseractLanguages(["por"])).toBe("eng+por");
    expect(resolveTesseractLanguages(["fra", "deu"])).toBe("eng+fra");
    expect(localTesseractEngineId("eng+por")).toBe("streakbooks-local-tesseract-eng-por");
  });

  it("never forwards an unbounded or caller-constructed Tesseract language expression", () => {
    expect(resolveTesseractLanguages(["eng+por"])).toBe("eng");
    expect(resolveTesseractLanguages(["../../remote-model"])).toBe("eng");
  });
});
