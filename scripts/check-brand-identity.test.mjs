import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  APPROVED_LOGO_HEIGHT,
  APPROVED_LOGO_PATH,
  APPROVED_LOGO_WIDTH,
  LEGACY_BRAND_ASSETS,
  verifyBrandAsset,
  verifyBrandReferences,
} from "./check-brand-identity.mjs";

test("approved logo pixels and proportions stay unchanged", () => {
  assert.equal(verifyBrandAsset(readFileSync(APPROVED_LOGO_PATH)), null);
  assert.equal(APPROVED_LOGO_WIDTH / APPROVED_LOGO_HEIGHT, 1100 / 230);
});

test("all global identity entry points share the single approved source", () => {
  assert.deepEqual(
    verifyBrandReferences({
      identity: readFileSync("src/lib/brand-identity.ts", "utf8"),
      component: readFileSync("src/components/brand/StreakBooksBrand.tsx", "utf8"),
      rootRoute: readFileSync("src/routes/__root.tsx", "utf8"),
      stylesheet: readFileSync("src/styles.css", "utf8"),
    }),
    [],
  );
});

test("integrity check rejects altered asset bytes and obsolete asset shapes", () => {
  const changed = Buffer.from(readFileSync(APPROVED_LOGO_PATH));
  changed[changed.length - 1] ^= 1;
  assert.match(verifyBrandAsset(changed), /pixels changed/);
  assert.match(verifyBrandAsset(Buffer.from("not png")), /missing or invalid/);
});

test("legacy generated marks, compact wordmarks and favicon derivatives are removed", () => {
  assert.deepEqual(
    LEGACY_BRAND_ASSETS.filter((asset) => {
      try {
        readFileSync(asset);
        return true;
      } catch {
        return false;
      }
    }),
    [],
  );
});

test("visual layout keeps responsive sizing on the approved aspect ratio", () => {
  const component = readFileSync("src/components/brand/StreakBooksBrand.tsx", "utf8");
  assert.match(component, /h-auto max-w-full[^\"]*object-contain/);
  assert.match(component, /STREAKBOOKS_BRAND\.logoWidth[\s\S]*STREAKBOOKS_BRAND\.logoHeight/);
});
