import { validateSettingsPanelSearch, type SettingsPanelId } from "./panels";
import { validateSettingsReturnTo } from "./return-context";
import { resolveSettingsCategory, SETTINGS_CATEGORIES, type SettingsCategory } from "./categories";

// Route search parsing for /settings. Kept apart from ./search (the field search index) so the
// router bootstrap does not load the capability registry or the Zod settings schemas.
/** Normalize untrusted deep-link parameters without changing valid billing links. */
export function parseSettingsSearch(search: Record<string, unknown>): {
  section: string;
  invalidSection?: boolean;
  plan?: string;
  interval?: "month" | "year";
  /** Promo code to pre-apply in checkout (e.g. from an accepted commercial offer). */
  code?: string;
  returnTo?: string;
  settingsPanel?: SettingsPanelId;
  settingsTrail?: SettingsPanelId[];
} {
  const candidate = search["plan"];
  const plan =
    typeof candidate === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(candidate)
      ? candidate
      : undefined;
  const interval =
    search["interval"] === "month" || search["interval"] === "year"
      ? search["interval"]
      : undefined;
  const code =
    typeof search["code"] === "string" && /^[A-Za-z0-9_-]{3,40}$/.test(search["code"])
      ? search["code"].toUpperCase()
      : undefined;
  const sectionCandidate = search["section"];
  const invalidSection =
    sectionCandidate !== undefined &&
    (typeof sectionCandidate !== "string" ||
      !SETTINGS_CATEGORIES.includes(sectionCandidate as SettingsCategory));
  const returnTo = validateSettingsReturnTo(search["returnTo"]);
  return {
    section: resolveSettingsCategory(search["section"]),
    ...(invalidSection ? { invalidSection: true } : {}),
    ...(plan ? { plan } : {}),
    ...(interval ? { interval } : {}),
    ...(code ? { code } : {}),
    ...(returnTo ? { returnTo } : {}),
    ...validateSettingsPanelSearch(search),
  };
}
