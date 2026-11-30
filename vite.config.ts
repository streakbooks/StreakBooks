// @lovable.dev/vite-tanstack-config bundles TanStack Start/Vite plugins — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";

function releaseRevision(): Plugin {
  return {
    name: "streakbooks-release-revision",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      const commit = process.env["VERCEL_GIT_COMMIT_SHA"];
      if (process.env["VERCEL_ENV"] !== "production" || !commit || !/^[a-f0-9]{40}$/.test(commit))
        return;
      this.emitFile({
        type: "asset",
        fileName: "release-revision.json",
        source: JSON.stringify({ commit, environment: "production" }),
      });
    },
  };
}

export default defineConfig({
  // Vercel deploy: configure the wrapper's single Nitro plugin instead of adding
  // a second plugin alongside its default Cloudflare build target.
  nitro: { preset: "vercel" },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [releaseRevision()],
  },
});
