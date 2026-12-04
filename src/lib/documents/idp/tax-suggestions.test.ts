import { describe, expect, it } from "vitest";
import { suggestTaxCodes, type TaxCodeEvidence } from "./tax-suggestions";

const codes: TaxCodeEvidence[] = [
  {
    id: "gb-vat-20",
    code: "VAT20",
    name: "Standard VAT",
    treatment: "standard",
    rateBps: 2000,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    jurisdictionCode: "GB",
    appliesTo: "purchases",
    isActive: true,
    isRecoverable: true,
  },
  {
    id: "ie-vat-20",
    code: "IE20",
    name: "Irish VAT",
    treatment: "standard",
    rateBps: 2000,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    jurisdictionCode: "IE",
    appliesTo: "purchases",
    isActive: true,
    isRecoverable: true,
  },
  {
    id: "gb-old-20",
    code: "OLD20",
    name: "Historic VAT",
    treatment: "standard",
    rateBps: 2000,
    effectiveFrom: "2020-01-01",
    effectiveTo: "2025-12-31",
    jurisdictionCode: "GB",
    appliesTo: "purchases",
    isActive: true,
    isRecoverable: true,
  },
];

describe("IDP effective purchase tax suggestions", () => {
  it("matches exact rates only within the configured jurisdiction and effective date", () => {
    const result = suggestTaxCodes({
      documentDate: "2026-04-01",
      jurisdictionCode: "GB",
      lines: [{ description: "Consulting", rateBps: 2000 }],
      codes,
    });
    expect(result[0]?.status).toBe("suggested");
    expect(result[0]?.candidates.map((code) => code.id)).toEqual(["gb-vat-20"]);
  });

  it("does not choose a tax treatment for a zero rate from the rate alone", () => {
    const result = suggestTaxCodes({
      documentDate: "2026-04-01",
      jurisdictionCode: "GB",
      lines: [{ description: "Professional services", rateBps: 0 }],
      codes,
    });
    expect(result[0]).toMatchObject({ status: "treatment_required", candidates: [] });
  });

  it("requires a human choice when same-rate effective codes have different treatments", () => {
    const result = suggestTaxCodes({
      documentDate: "2026-04-01",
      jurisdictionCode: "GB",
      lines: [{ description: "Service", rateBps: 2000 }],
      codes: [
        codes[0]!,
        { ...codes[0]!, id: "gb-reverse", code: "RC20", treatment: "reverse_charge" },
      ],
    });
    expect(result[0]).toMatchObject({ status: "choice_required" });
    expect(result[0]?.candidates).toHaveLength(2);
  });

  it("requires a document date and does not use a jurisdictional rate as a global default", () => {
    expect(
      suggestTaxCodes({
        documentDate: null,
        jurisdictionCode: "GB",
        lines: [{ description: "Service", rateBps: 2000 }],
        codes,
      })[0]?.status,
    ).toBe("date_required");
    expect(
      suggestTaxCodes({
        documentDate: "2026-04-01",
        jurisdictionCode: null,
        lines: [{ description: "Service", rateBps: 2000 }],
        codes,
      })[0]?.status,
    ).toBe("no_matching_code");
  });
});
