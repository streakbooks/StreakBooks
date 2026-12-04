import { validatePreferences, type ShortcutPreferences } from "./keybindings";

export type ShortcutProfile = { name: string; bindings: ShortcutPreferences };
export const SHORTCUT_PROFILES_KEY = "keyboard_shortcut_profiles";
export const MAX_SHORTCUT_PROFILES = 12;

export function validateShortcutProfiles(input: unknown): ShortcutProfile[] {
  if (!Array.isArray(input) || input.length > MAX_SHORTCUT_PROFILES) {
    throw new Error("Choose up to 12 keyboard shortcut profiles.");
  }
  const names = new Set<string>();
  return Array.from(input, (item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        !("name" in item) || typeof item.name !== "string" ||
        !("bindings" in item)) {
      throw new Error("Invalid keyboard shortcut profile.");
    }
    const name = item.name.trim();
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new Error("Enter a profile name of 1–60 characters.");
    }
    const key = name.toLocaleLowerCase("en-US");
    if (names.has(key)) throw new Error("Profile names must be unique.");
    names.add(key);
    return { name, bindings: validatePreferences(item.bindings) };
  });
}
