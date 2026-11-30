import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import ts from "typescript";

// Sum the static JS import graph of the emitted client and router/bootstrap chunks.
// Lazy screens are intentionally outside this graph. This is a build budget, not a page-load benchmark.
const assets = path.resolve(".vercel/output/static/assets");
// Rebased for the lazy Chart of Accounts detail route: its generated router entry
// adds 737 raw bytes, while the screen and its server functions remain split out.
const CLIENT_BOOTSTRAP_BUDGET_BYTES = 1_051_000;
if (!fs.existsSync(assets)) throw new Error("Run npm run build before checking the client budget.");
const roots = fs.readdirSync(assets).filter((name) => /^(client|index)-[^.]+\.js$/.test(name));
if (
  !roots.some((name) => name.startsWith("client-")) ||
  !roots.some((name) => name.startsWith("index-"))
) {
  throw new Error("Client/bootstrap output names changed. Review the budget entry points.");
}
const visited = new Set();
function visit(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const source = fs.readFileSync(file, "utf8");
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  for (const node of root.statements) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text.startsWith(".")
    ) {
      const dependency = path.resolve(path.dirname(file), node.moduleSpecifier.text);
      if (/\.m?js$/.test(dependency)) visit(dependency);
    }
  }
}
for (const root of roots) visit(path.join(assets, root));
let bytes = 0;
let gzip = 0;
for (const file of visited) {
  const source = fs.readFileSync(file);
  bytes += source.length;
  gzip += gzipSync(source).length;
}
console.log(`Client bootstrap: ${visited.size} modules, ${bytes} bytes, ${gzip} gzip bytes.`);
if (bytes > CLIENT_BOOTSTRAP_BUDGET_BYTES || gzip > 320_000) {
  // Name the heaviest eager modules so the review can start from evidence.
  const largest = [...visited]
    .map((file) => ({ file: path.basename(file), size: fs.statSync(file).size }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 25);
  for (const { file, size } of largest) console.log(`  ${String(size).padStart(9)}  ${file}`);
  throw new Error(
    `Client bootstrap exceeds the reviewed JS budget (${CLIENT_BOOTSTRAP_BUDGET_BYTES.toLocaleString()} raw / 320,000 gzip bytes). Review eager imports before changing the budget.`,
  );
}

