import { describe, expect, it } from "vitest";
import { formatExtractedValue } from "./display";

describe("extracted value display", () => {
  it("shows money in its currency instead of raw JSON", () => {
    expect(formatExtractedValue({ minor: 719800, currency: "INR" })).toBe("INR 7,198.00");
    expect(formatExtractedValue({ minor: 1500, currency: "JPY" })).toBe("JPY 1,500");
    expect(formatExtractedValue({ minor: 12345, currency: "usd" })).toBe("USD 123.45");
  });

  it("keeps text and numbers as they are", () => {
    expect(formatExtractedValue("QA-INV-1001")).toBe("QA-INV-1001");
    expect(formatExtractedValue(18)).toBe("18");
  });
});
