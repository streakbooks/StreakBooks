import { describe, expect, it } from "vitest";
import { amountTextToMinor, currencyDigits, minorToAmountText } from "./review-amount";

describe("review form amounts", () => {
  it("shows stored minor units as the amount printed on the document", () => {
    expect(minorToAmountText(719800, "INR")).toBe("7198.00");
    expect(minorToAmountText(5, "USD")).toBe("0.05");
    expect(minorToAmountText(1500, "JPY")).toBe("1500");
    expect(minorToAmountText(null, "INR")).toBe("");
    expect(currencyDigits("bad")).toBe(2);
  });

  it("converts typed amounts to minor units exactly", () => {
    expect(amountTextToMinor("7198.00", "INR")).toBe(719800);
    expect(amountTextToMinor("7,198", "INR")).toBe(719800);
    expect(amountTextToMinor("0.1", "INR")).toBe(10);
    expect(amountTextToMinor("1500", "JPY")).toBe(1500);
    expect(amountTextToMinor("", "INR")).toBeNull();
    expect(amountTextToMinor("12.345", "INR")).toBeUndefined();
    expect(amountTextToMinor("-5", "INR")).toBeUndefined();
    expect(amountTextToMinor("1.5", "JPY")).toBeUndefined();
  });
});
