import { describe, expect, it } from "vitest";
import { formatBytes, formatFeatureLimit, isByteMetered } from "./limit-format";

describe("limit formatting", () => {
  it("shows storage in GB, not bytes", () => {
    expect(formatBytes(1073741824)).toBe("1 GB");
    expect(formatBytes(10737418240)).toBe("10 GB");
    expect(formatBytes(53687091200)).toBe("50 GB");
    expect(formatBytes(1610612736)).toBe("1.5 GB");
    expect(formatBytes(512 * 1024 * 1024)).toBe("512 MB");
    expect(formatFeatureLimit("storage_bytes", 1073741824)).toBe("1 GB");
    expect(isByteMetered("storage_bytes")).toBe(true);
  });

  it("keeps counts as numbers and null as unlimited", () => {
    expect(formatFeatureLimit("accountant_seats", 3)).toBe("3");
    expect(formatFeatureLimit("ai_queries", 2000)).toBe("2,000");
    expect(formatFeatureLimit("ai_queries", null)).toBe("unlimited");
  });
});
