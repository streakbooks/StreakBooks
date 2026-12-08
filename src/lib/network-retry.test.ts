import { describe, expect, it, vi } from "vitest";
import { isNetworkFailure, retryNetworkFailures, withNetworkRetry } from "./network-retry";

describe("network retry for safe reads", () => {
  it("recognises browser network failures only", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkFailure(new TypeError("Load failed"))).toBe(true);
    expect(isNetworkFailure(new Error("Failed to fetch"))).toBe(false);
    expect(isNetworkFailure(new Error("Permission denied"))).toBe(false);
    expect(retryNetworkFailures(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(retryNetworkFailures(2, new TypeError("Failed to fetch"))).toBe(false);
    expect(retryNetworkFailures(0, new Error("Azure is not enabled"))).toBe(false);
  });

  it("retries a read once after a network failure, and never after a server error", async () => {
    const flaky = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("ok");
    await expect(withNetworkRetry(flaky)).resolves.toBe("ok");
    expect(flaky).toHaveBeenCalledTimes(2);
    const denied = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("Permission denied"));
    await expect(withNetworkRetry(denied)).rejects.toThrow("Permission denied");
    expect(denied).toHaveBeenCalledTimes(1);
  });
});
