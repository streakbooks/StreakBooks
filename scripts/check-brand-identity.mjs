import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const APPROVED_LOGO_SHA256 =
  "40ed9a7a43e9ca88453671a49061909a818421823c064bef9f617ff3d930d04c";
export const APPROVED_LOGO_WIDTH = 1100;
export const APPROVED_LOGO_HEIGHT = 230;
export const APPROVED_LOGO_PATH = "public/brand/streakbooks-logo.png";
export const LEGACY_BRAND_ASSETS = [
  "public/brand/streakbooks-mark.png",
  "public/brand/streakbooks-compact.svg",
  "public/brand/apple-touch-icon.png",
  "public/favicon.png",
  "public/favicon.ico",
  "public/og-image.png",
];

export function verifyBrandAsset(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24) return "Brand logo file is missing or invalid.";
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
    return "Approved brand logo must be a PNG.";
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width !== APPROVED_LOGO_WIDTH || height !== APPROVED_LOGO_HEIGHT)
    return `Brand logo dimensions changed: expected ${APPROVED_LOGO_WIDTH}x${APPROVED_LOGO_HEIGHT}, found ${width}x${height}.`;
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== APPROVED_LOGO_SHA256)
    return `Brand logo pixels changed: expected SHA-256 ${APPROVED_LOGO_SHA256}, found ${hash}.`;
  return null;
}

export function verifyBrandReferences({ identity, component, rootRoute, stylesheet }) {
  const problems = [];
  if (!identity.includes('logoSrc: "/brand/streakbooks-logo.png"'))
    problems.push("Central brand identity must point to the approved PNG.");
  if (
    !component.includes("src={STREAKBOOKS_BRAND.logoSrc}") ||
    /streakbooks-(?:mark|compact)/i.test(component)
  )
    problems.push("The shared brand component must use only the central logo source.");
  if (!rootRoute.includes("STREAKBOOKS_BRAND.logoSrc"))
    problems.push("Application icon and social image references must use the central logo source.");
  if (/\.lb-brand-mark(?:[\s:{.]|$)/.test(stylesheet))
    problems.push("Remove the obsolete CSS-drawn brand mark.");
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const assetError = verifyBrandAsset(readFileSync(resolve(root, APPROVED_LOGO_PATH)));
  const referenceErrors = verifyBrandReferences({
    identity: readFileSync(resolve(root, "src/lib/brand-identity.ts"), "utf8"),
    component: readFileSync(resolve(root, "src/components/brand/StreakBooksBrand.tsx"), "utf8"),
    rootRoute: readFileSync(resolve(root, "src/routes/__root.tsx"), "utf8"),
    stylesheet: readFileSync(resolve(root, "src/styles.css"), "utf8"),
  });
  for (const legacyAsset of LEGACY_BRAND_ASSETS) {
    if (existsSync(resolve(root, legacyAsset)))
      referenceErrors.push(`Obsolete brand asset still exists: ${legacyAsset}.`);
  }
  const errors = [assetError, ...referenceErrors].filter(Boolean);
  if (errors.length) {
    for (const error of errors) console.error(`Brand identity check failed: ${error}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Approved StreakBooks logo integrity verified (${APPROVED_LOGO_WIDTH}x${APPROVED_LOGO_HEIGHT}, SHA-256 ${APPROVED_LOGO_SHA256}).`,
    );
  }
}
