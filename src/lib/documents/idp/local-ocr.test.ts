import { describe, expect, it } from "vitest";
import { isPdfTextPage, pdfTextItemsToLines, pdfTextItemsToOcrLines } from "./pdf-text";

describe("local PDF text parsing", () => {
  it("preserves top-to-bottom reading order and sorts same-row text by position", () => {
    const lines = pdfTextItemsToLines([
      { str: "Total", transform: [1, 0, 0, 1, 10, 20], width: 24, height: 10 },
      { str: "$18.40", transform: [1, 0, 0, 1, 120, 20], width: 32, height: 10 },
      { str: "Invoice 42", transform: [1, 0, 0, 1, 10, 100], width: 50, height: 10 },
      { str: " ", transform: [1, 0, 0, 1, 5, 120], width: 2, height: 10 },
    ]);
    expect(lines).toEqual(["Invoice 42", "Total $18.40"]);
    expect(isPdfTextPage(lines)).toBe(true);
    expect(isPdfTextPage(["short"])).toBe(false);
  });

  it("ignores non-text marked content and malformed positioned items", () => {
    expect(
      pdfTextItemsToLines([
        null,
        { type: "beginMarkedContent", tag: "P" },
        { str: "missing position", transform: [] },
      ]),
    ).toEqual([]);
  });

  it("maps digital PDF text to viewport evidence regions", () => {
    const lines = pdfTextItemsToOcrLines(
      [
        { str: "Total", transform: [1, 0, 0, 1, 10, 20], width: 24, height: 10 },
        { str: "$18.40", transform: [1, 0, 0, 1, 120, 20], width: 32, height: 10 },
      ],
      2,
      ([left, top, right, bottom]) => [left, top, right, bottom],
    );

    expect(lines).toEqual([
      {
        text: "Total $18.40",
        region: {
          page: 2,
          polygon: [
            { x: 10, y: 20 },
            { x: 152, y: 20 },
            { x: 152, y: 30 },
            { x: 10, y: 30 },
          ],
        },
      },
    ]);
  });
});
