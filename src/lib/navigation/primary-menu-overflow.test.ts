import { describe, expect, it } from "vitest";
import { visiblePrimaryMenuCount } from "./primary-menu-overflow";

describe("primary navigation overflow", () => {
  it("shows all menus when they fit and reserves space for More when they do not", () => {
    expect(visiblePrimaryMenuCount([100, 110, 120], 338)).toBe(3);
    expect(visiblePrimaryMenuCount([100, 110, 120], 300)).toBe(2);
    expect(visiblePrimaryMenuCount([100, 110, 120], 186)).toBe(1);
    expect(visiblePrimaryMenuCount([60, 70, 80], 82)).toBe(0);
  });

  it("keeps the largest leading set in order and treats invalid widths safely", () => {
    expect(visiblePrimaryMenuCount([130, 95, 115, 130], 315)).toBe(2);
    expect(visiblePrimaryMenuCount([], 900)).toBe(0);
    expect(visiblePrimaryMenuCount([40, 40], Number.NaN)).toBe(0);
  });

  it("fits more primary labels after removing chevron width", () => {
    expect(visiblePrimaryMenuCount([78, 88, 98], 282)).toBe(3);
    expect(visiblePrimaryMenuCount([99, 109, 119], 282)).toBe(2);
  });
});
