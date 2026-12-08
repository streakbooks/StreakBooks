import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Architecture guard: local OCR (PDF.js text, PaddleOCR, Tesseract) runs only in the browser and
 * must never reach the Azure provider, server-only modules or Node built-ins. This walks the real
 * static import graph from the local OCR entry modules, so a new import anywhere in the chain is
 * caught, not only in the entry files.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const LOCAL_OCR_ENTRIES = [
  "lib/documents/idp/local-capture.ts",
  "lib/documents/idp/local-ocr.ts",
  "lib/documents/idp/local-download.ts",
  "lib/documents/ocr-provenance.ts",
];
const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "events",
  "fs",
  "fs/promises",
  "http",
  "http2",
  "https",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "readline",
  "stream",
  "tls",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);
/** Text that only server or Azure code has any reason to contain. */
const FORBIDDEN_SOURCE = [
  /\bprocess\.env\b/,
  /cognitiveservices\.azure\.com/,
  /\bcreateServerFn\b/,
  /AZURE_DOCUMENT_INTELLIGENCE_/,
  /Ocp-Apim-Subscription-Key/,
];

type Graph = { files: string[]; packages: string[]; sources: Map<string, string> };
type Reader = { exists: (file: string) => boolean; read: (file: string) => string };

const SPECIFIERS = [
  /\bimport\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']/g,
  /\bexport\s+(?:type\s+)?[^'"]*?\sfrom\s+["']([^"']+)["']/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

function specifiersOf(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of SPECIFIERS)
    for (const match of source.matchAll(pattern)) if (match[1]) found.add(match[1]);
  return [...found];
}

function resolveLocal(from: string, specifier: string, reader: Reader): string | null {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : path.resolve(path.dirname(from), specifier);
  const clean = base.replace(/\?.*$/, "");
  for (const candidate of [
    clean,
    `${clean}.ts`,
    `${clean}.tsx`,
    path.join(clean, "index.ts"),
    path.join(clean, "index.tsx"),
  ])
    if (/\.(ts|tsx)$/.test(candidate) && reader.exists(candidate)) return candidate;
  return null;
}

function walk(entries: string[], reader: Reader): Graph {
  const files = new Set<string>();
  const packages = new Set<string>();
  const sources = new Map<string, string>();
  const queue = entries.map((entry) => path.join(SRC, entry));
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = reader.read(file);
    sources.set(file, source);
    for (const specifier of specifiersOf(source)) {
      if (specifier.startsWith(".") || specifier.startsWith("@/")) {
        const resolved = resolveLocal(file, specifier, reader);
        if (resolved) queue.push(resolved);
        else if (!/\.(css|svg|png|wasm|json|mjs)(\?.*)?$/.test(specifier))
          throw new Error(`Unresolved import ${specifier} in ${file}`);
      } else packages.add(specifier.replace(/\?.*$/, ""));
    }
  }
  return {
    files: [...files].map((file) => path.relative(SRC, file)),
    packages: [...packages],
    sources,
  };
}

function violations(graph: Graph): string[] {
  const problems: string[] = [];
  for (const file of graph.files) {
    if (/\.server\.tsx?$/.test(file)) problems.push(`server-only module: ${file}`);
    if (/\.functions\.tsx?$/.test(file)) problems.push(`server function module: ${file}`);
    if (/(^|\/)ocr-(provider|config)\b/.test(file)) problems.push(`Azure provider module: ${file}`);
  }
  for (const name of graph.packages) {
    if (name.startsWith("node:") || NODE_BUILTINS.has(name))
      problems.push(`Node built-in: ${name}`);
    if (name.startsWith("@tanstack/react-start")) problems.push(`server framework: ${name}`);
    if (name.startsWith("@azure/")) problems.push(`Azure SDK: ${name}`);
  }
  for (const [file, source] of graph.sources)
    for (const pattern of FORBIDDEN_SOURCE)
      if (pattern.test(source))
        problems.push(`${path.relative(SRC, file)} contains server-only code (${pattern.source})`);
  return problems;
}

const disk: Reader = { exists: existsSync, read: (file) => readFileSync(file, "utf8") };

describe("local OCR / Azure separation", () => {
  it("never imports the Azure provider, server-only modules or Node built-ins", () => {
    const graph = walk(LOCAL_OCR_ENTRIES, disk);
    // The walk really covered the local engines, not just the entry files.
    expect(graph.files).toEqual(
      expect.arrayContaining([
        "lib/documents/idp/local-ocr.ts",
        "lib/documents/idp/engine.ts",
        "lib/documents/idp/suggestions.ts",
      ]),
    );
    expect(graph.packages).toEqual(expect.arrayContaining(["tesseract.js", "pdfjs-dist"]));
    expect(violations(graph)).toEqual([]);
  });

  it("detects a forbidden import anywhere in the chain", () => {
    const fake = new Map<string, string>([
      [path.join(SRC, "lib/documents/idp/local-capture.ts"), 'import { x } from "./helper";'],
      [
        path.join(SRC, "lib/documents/idp/helper.ts"),
        'import { submitAzureOcr } from "@/lib/documents/ocr-provider.server";\nimport { createHash } from "node:crypto";',
      ],
      [
        path.join(SRC, "lib/documents/ocr-provider.server.ts"),
        'const key = process.env["AZURE_DOCUMENT_INTELLIGENCE_KEY"];',
      ],
    ]);
    const reader: Reader = { exists: (file) => fake.has(file), read: (file) => fake.get(file)! };
    const problems = violations(walk(["lib/documents/idp/local-capture.ts"], reader));
    expect(problems).toEqual(
      expect.arrayContaining([
        "server-only module: lib/documents/ocr-provider.server.ts",
        "Azure provider module: lib/documents/ocr-provider.server.ts",
        "Node built-in: node:crypto",
      ]),
    );
  });
});
