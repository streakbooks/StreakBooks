import { describe, expect, it } from "vitest";
import { isProcurementProfile, procurementProfilePreset } from "./procurement-profiles";
import { purchasesConfigSchema } from "@/lib/settings/registry";

describe("procurement profile presets", () => {
  it("offers the four supported organisation profiles", () => {
    expect(
      ["small_business", "professional", "advanced", "enterprise"].every(isProcurementProfile),
    ).toBe(true);
    expect(isProcurementProfile("standard")).toBe(false);
  });

  it("progressively activates requisitions and receipt matching", () => {
    expect(procurementProfilePreset("small_business")).toEqual({
      requisitions_enabled: false,
      three_way_matching: false,
      four_way_matching: false,
    });
    expect(procurementProfilePreset("professional")).toEqual({
      requisitions_enabled: true,
      three_way_matching: false,
      four_way_matching: false,
    });
    expect(procurementProfilePreset("advanced")).toEqual({
      requisitions_enabled: true,
      three_way_matching: true,
      four_way_matching: false,
    });
    expect(procurementProfilePreset("enterprise")).toEqual({
      requisitions_enabled: true,
      three_way_matching: true,
      four_way_matching: true,
    });
  });

  it("returns a fresh preset that organizations can customize", () => {
    const preset = procurementProfilePreset("advanced");
    preset.requisitions_enabled = false;
    expect(procurementProfilePreset("advanced").requisitions_enabled).toBe(true);
  });

  it("requires three-way matching whenever four-way inspection is enabled", () => {
    expect(
      purchasesConfigSchema.safeParse({ three_way_matching: false, four_way_matching: true })
        .success,
    ).toBe(false);
    expect(
      purchasesConfigSchema.safeParse({ three_way_matching: true, four_way_matching: true })
        .success,
    ).toBe(true);
  });

  it("keeps PO invoice price matching exact by default and bounds tolerance values", () => {
    expect(purchasesConfigSchema.parse({}).po_price_tolerance_minor).toBe(0);
    expect(purchasesConfigSchema.parse({}).po_price_tolerance_bps).toBe(0);
    expect(
      purchasesConfigSchema.safeParse({
        po_price_tolerance_minor: 500,
        po_price_tolerance_bps: 250,
      }).success,
    ).toBe(true);
    expect(purchasesConfigSchema.safeParse({ po_price_tolerance_minor: -1 }).success).toBe(false);
    expect(purchasesConfigSchema.safeParse({ po_price_tolerance_bps: 10001 }).success).toBe(false);
  });
});
