import { describe, expect, it } from "vitest";
import {
  adminAreas,
  adminTargetKey,
  billingViews,
  locateAdminPage,
  parseBillingSearch,
  relocatedBillingViews,
  relocatedSections,
  visibleAreas,
} from "./admin-areas";
import { sections } from "./catalog";

const allPages = adminAreas.flatMap((area) => area.pages);

describe("platform admin areas", () => {
  it("gives every page a unique destination and id", () => {
    const keys = allPages.map((p) => adminTargetKey(p.target));
    expect(new Set(keys).size).toBe(keys.length);
    const ids = allPages.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("places every legacy section and billing console in exactly one area", () => {
    for (const [section] of sections) {
      if (section in relocatedSections) {
        expect(allPages.some((p) => adminTargetKey(p.target) === `section:${section}`)).toBe(false);
        continue;
      }
      expect(
        allPages.filter((p) => adminTargetKey(p.target) === `section:${section}`),
      ).toHaveLength(1);
    }
    for (const view of billingViews) {
      if (view in relocatedBillingViews) {
        expect(allPages.some((p) => adminTargetKey(p.target) === `billing:${view}`)).toBe(false);
        continue;
      }
      expect(allPages.filter((p) => adminTargetKey(p.target) === `billing:${view}`)).toHaveLength(
        1,
      );
    }
  });

  it("shows nothing without platform permissions", () => {
    expect(visibleAreas([])).toEqual([]);
  });

  it("shows support staff only the pages their permissions open", () => {
    const areas = visibleAreas(["support.view"]);
    expect(areas.map((a) => a.id)).toEqual(["customers", "operations"]);
    expect(areas[0]!.pages.map((p) => p.id)).toEqual(["cases", "support"]);
    expect(areas[1]!.pages.map((p) => p.id)).toEqual(["incidents"]);
  });

  it("opens commercial, subscription and billing areas with billing.view", () => {
    const ids = visibleAreas(["billing.view"]).map((a) => a.id);
    expect(ids).toEqual(["commercial", "subscriptions", "entitlements", "billing", "analytics"]);
  });

  it("locates the active page from the URL, including defaults", () => {
    expect(locateAdminPage({ pathname: "/platform", search: {} })?.page.id).toBe("dashboard");
    expect(
      locateAdminPage({ pathname: "/platform/", search: { section: "businesses" } })?.area.id,
    ).toBe("customers");
    expect(locateAdminPage({ pathname: "/platform/billing", search: {} })?.page.id).toBe("pricing");
    expect(
      locateAdminPage({ pathname: "/platform/billing", search: { view: "trials" } })?.area.id,
    ).toBe("subscriptions");
    expect(
      locateAdminPage({ pathname: "/platform/operations", search: { module: "releases" } })?.area
        .id,
    ).toBe("operations");
    expect(
      locateAdminPage({ pathname: "/platform/automation", search: { module: "rules" } })?.page.id,
    ).toBe("alert-rules");
    expect(
      locateAdminPage({
        pathname: "/platform/subscriptions/20000000-0000-4000-8000-000000000001",
        search: {},
      })?.page.id,
    ).toBe("subscriptions");
    expect(locateAdminPage({ pathname: "/platform/subscriptions", search: {} })?.area.id).toBe(
      "subscriptions",
    );
    expect(
      locateAdminPage({ pathname: "/platform/industries/education", search: {} })?.page.id,
    ).toBe("industries");
    expect(
      locateAdminPage({ pathname: "/platform/features/bank_feeds", search: {} })?.area.id,
    ).toBe("product");
    // A path prefix must be a whole segment.
    expect(locateAdminPage({ pathname: "/platform/featuresx", search: {} })).toBeUndefined();
    expect(locateAdminPage({ pathname: "/accounting", search: {} })).toBeUndefined();
  });

  it("clears unknown billing views so the page opens plans and prices", () => {
    expect(parseBillingSearch({ view: "../../etc" })).toEqual({ view: undefined });
    expect(parseBillingSearch({})).toEqual({ view: undefined });
    expect(parseBillingSearch({ view: "finance" })).toEqual({ view: "finance" });
  });
});
