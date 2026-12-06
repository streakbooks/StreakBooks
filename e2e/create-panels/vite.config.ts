import path from "node:path";
import { readFileSync } from "node:fs";
import base from "../voice/vite.config.ts";
export default {
  ...base,
  root: import.meta.dirname,
  cacheDir: path.resolve(import.meta.dirname, "../../node_modules/.vite-create-panels"),
  plugins: [
    {
      ...base.plugins![0],
      load(id: string) {
        // Vite may prefix a virtual ID with its importer path on Windows.
        // Normalize back to the NUL-prefixed fixture ID before calling the base loader.
        const marker = "\0voice-api:";
        const virtualApiIndex = id.indexOf(marker);
        if (virtualApiIndex < 0) return;
        const encodedPath = id.slice(virtualApiIndex + marker.length);
        const sourcePath = Buffer.from(encodedPath, "base64url").toString("utf8");
        const source = readFileSync(sourcePath, "utf8");
        const names = [...source.matchAll(/export\s+(?:const|(?:async\s+)?function)\s+(\w+)/g)].map(
          (match) => match[1]!,
        );
        return (
          `import { call, defaults } from ${JSON.stringify(path.resolve(import.meta.dirname, "server-fixture.ts"))};\n` +
          names
            .map((name) =>
              name === "DEFAULT_BILL_WORKSPACE_PREFS"
                ? `export const ${name} = defaults;`
                : `export const ${name} = (...args) => call(${JSON.stringify(name)}, args);`,
            )
            .join("\n")
        );
      },
    },
    ...base.plugins!.slice(1),
  ],
  server: { host: "127.0.0.1", port: 8107, strictPort: true, hmr: false, watch: null },
};
