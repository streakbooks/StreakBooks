import { describe, expect, it } from "vitest";
import { MODULE_REGISTRY } from "@/lib/modules/registry";
import { SIDEBAR_MODULE_PATHS } from "@/lib/modules/sidebar-paths";

describe("sidebar module paths", () => {
  it("matches the sidebar entries of the module registry exactly, in order", () => {
    expect([...SIDEBAR_MODULE_PATHS]).toEqual(
      MODULE_REGISTRY.filter((module) => module.inSidebar).map((module) => module.path),
    );
  });
});
