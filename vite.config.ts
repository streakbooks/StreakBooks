// @lovable.dev/vite-tanstack-config bundles TanStack Start/Vite plugins — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

function pdfViewerIconUrls(): Plugin {
  return {
    name: "streakbooks-pdf-viewer-icon-urls",
    enforce: "pre",
    transform(css, id) {
      const file = id.split("?")[0]!;
      if (!file.replaceAll("\\", "/").endsWith("/pdfjs-dist/web/pdf_viewer.css")) return;

      // PDF.js stores relative icon URLs in custom properties. Lightning CSS
      // cannot resolve those after bundling, so make only these package URLs self-contained.
      return css.replace(/url\(["']?images\/([\w-]+\.svg)["']?\)/g, (_, icon: string) => {
        const asset = join(dirname(file), "images", icon);
        this.addWatchFile(asset);
        return `url("data:image/svg+xml;base64,${readFileSync(asset).toString("base64")}")`;
      });
    },
  };
}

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
  // Configure the wrapper's Nitro plugin directly to avoid registering a second Nitro build.
  nitro: { preset: "vercel" },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [pdfViewerIconUrls(), releaseRevision()],
  },
});
