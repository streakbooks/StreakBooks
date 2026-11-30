import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const clientSource = readFileSync(new URL("./client.ts", import.meta.url), "utf8");

describe("Supabase browser environment access", () => {
  it("uses statically addressable Vite properties for browser configuration", () => {
    expect(clientSource).toContain("import.meta.env.VITE_SUPABASE_URL");
    expect(clientSource).toContain("import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY");
    expect(clientSource).not.toContain('import.meta.env["VITE_SUPABASE_URL"]');
    expect(clientSource).not.toContain('import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]');
  });
});
