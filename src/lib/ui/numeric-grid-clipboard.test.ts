import { describe, expect, it } from "vitest";
import { parseNumericGridClipboard } from "./numeric-grid-clipboard";

describe("numeric grid clipboard", () => {
  it("leaves scalar values and single-line commas to the native field", () => {
    expect(parseNumericGridClipboard("1,234.56")).toBeNull();
    expect(parseNumericGridClipboard("1,234.56\n")).toBeNull();
    expect(parseNumericGridClipboard("1,2")).toBeNull();
  });
  it("preserves amount separators in one-column spreadsheet pastes", () => {
    expect(parseNumericGridClipboard("1,234.56\r\n2,345.67\r\n")).toEqual([
      ["1,234.56"],
      ["2,345.67"],
    ]);
  });
  it("parses TSV, empty cells and BOM without reinterpreting values", () => {
    expect(parseNumericGridClipboard("\uFEFF1\t2\r\n3\t4\r\n")).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(parseNumericGridClipboard("1\t\t3")).toEqual([["1", "", "3"]]);
  });
  it("rejects excessive row and character counts", () => {
    expect(() => parseNumericGridClipboard("1\n".repeat(201))).toThrow(/200/);
    expect(() => parseNumericGridClipboard("1\t" + "2".repeat(65536))).toThrow(/large/);
  });
});
