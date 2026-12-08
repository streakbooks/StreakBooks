import { NAVIGATION_SHORTCUTS } from "./navigation-actions";
import { PDF_VIEWER_SHORTCUTS } from "./pdf-viewer-actions";

/** Keyboard bindings are preferences, never executable code or permission grants. */
export const SHORTCUT_ACTIONS = [
  {
    id: "global.search",
    category: "Global",
    label: "Open command palette",
    description: "Search records, pages and reports.",
    defaults: ["Ctrl+K", "Meta+K"],
  },
  {
    id: "navigation.sidebar",
    category: "Navigation",
    label: "Toggle sidebar width",
    description: "Collapse or expand the desktop sidebar in sidebar layout.",
    defaults: [],
  },
  {
    id: "settings.search",
    category: "Settings",
    label: "Search settings",
    description: "Find settings and modules while in the Settings workspace.",
    defaults: ["Ctrl+Shift+K", "Meta+Shift+K"],
  },
  ...PDF_VIEWER_SHORTCUTS,
  ...NAVIGATION_SHORTCUTS,
] as const;

export type ShortcutId = (typeof SHORTCUT_ACTIONS)[number]["id"];
export type ShortcutPreferences = Partial<Record<ShortcutId, string[]>>;
export const SHORTCUT_PREFERENCE_KEY = "keyboard_shortcuts";
const modifiers = ["Ctrl", "Alt", "Shift", "Meta"] as const;
// Conservative allowlist: no plain characters, text-editing keys, browser navigation,
// OS function keys, or Control/Meta+Alt (often AltGraph). Native interception varies.
export function normalizeBinding(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const parts = value.split("+");
  const key = parts.pop()?.toUpperCase();
  if (!key || !/^[A-Z0-9]$/.test(key)) return null;
  const mods = new Set(parts);
  if (mods.size !== parts.length || parts.some((p) => !modifiers.some((m) => m === p))) return null;
  if (!mods.has("Ctrl") && !mods.has("Meta") && !mods.has("Alt")) return null;
  if (
    (mods.has("Ctrl") && mods.has("Meta")) ||
    (mods.has("Alt") && (mods.has("Ctrl") || mods.has("Meta")))
  )
    return null;
  if (mods.has("Alt") && !mods.has("Shift")) return null;
  if ((mods.has("Ctrl") || mods.has("Meta")) && /^[0-9ACDFGHJLNOPQRSTUV WXYZ]$/.test(key))
    return null;
  if (mods.has("Alt") && /^[0-9]$/.test(key)) return null;
  return [...modifiers.filter((m) => mods.has(m)), key].join("+");
}
export function effectiveBindings(
  preferences: ShortcutPreferences,
  id: ShortcutId,
): readonly string[] {
  return preferences[id] ?? SHORTCUT_ACTIONS.find((action) => action.id === id)!.defaults;
}
export function validatePreferences(input: unknown): ShortcutPreferences {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid keyboard shortcut preferences.");
  }
  const result: ShortcutPreferences = {};
  for (const [id, values] of Object.entries(input)) {
    if (
      !SHORTCUT_ACTIONS.some((action) => action.id === id) ||
      !Array.isArray(values) ||
      values.length > 4
    ) {
      throw new Error("Unknown shortcut action or too many bindings.");
    }
    const bindings = Array.from(values, (value, index) =>
      Object.prototype.hasOwnProperty.call(values, index) ? normalizeBinding(value) : null,
    );
    if (bindings.some((binding) => binding === null))
      throw new Error("Unsupported or reserved shortcut.");
    if (new Set(bindings).size !== bindings.length) throw new Error("Duplicate shortcut.");
    result[id as ShortcutId] = bindings as string[];
  }
  const used = new Set<string>();
  for (const action of SHORTCUT_ACTIONS) {
    for (const binding of effectiveBindings(result, action.id)) {
      if (used.has(binding)) throw new Error("Shortcut is already assigned to another action.");
      used.add(binding);
    }
  }
  return result;
}
/** Replace a binding atomically, without losing the previous binding on conflict. */
export function editShortcutBinding(
  preferences: ShortcutPreferences,
  id: ShortcutId,
  previous: string | null,
  next: string,
): ShortcutPreferences {
  const current = effectiveBindings(preferences, id);
  if (previous !== null && !current.includes(previous)) {
    throw new Error("The original shortcut has changed. Refresh and try again.");
  }
  const bindings =
    previous === null
      ? [...current, next]
      : current.map((binding) => (binding === previous ? next : binding));
  return validatePreferences({ ...preferences, [id]: bindings });
}

export function bindingFromEvent(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "isComposing" | "getModifierState"
  >,
): string | null {
  if (event.isComposing || event.getModifierState("AltGraph")) return null;
  return normalizeBinding(
    [
      ...(event.ctrlKey ? ["Ctrl"] : []),
      ...(event.altKey ? ["Alt"] : []),
      ...(event.shiftKey ? ["Shift"] : []),
      ...(event.metaKey ? ["Meta"] : []),
      event.key,
    ].join("+"),
  );
}
export function matchesShortcut(event: KeyboardEvent, bindings: readonly string[]): boolean {
  if (event.defaultPrevented || event.repeat || event.isComposing) return false;
  if (
    typeof document !== "undefined" &&
    document.querySelector("[role=dialog][data-state=open], [role=alertdialog][data-state=open]")
  )
    return false;
  if (
    event
      .composedPath()
      .some(
        (target) =>
          target instanceof Element &&
          (target.closest(
            "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox'], [data-shortcut-recorder]",
          ) ||
            target.closest("[role='dialog'], [role='alertdialog'], [role='menu'], [role='grid']")),
      )
  )
    return false;
  const binding = bindingFromEvent(event);
  return binding !== null && bindings.includes(binding);
}
export function ariaBindings(bindings: readonly string[]): string | undefined {
  return bindings.length
    ? bindings.map((binding) => binding.replace(/^Ctrl(?=\+)/, "Control")).join(" ")
    : undefined;
}

/** Portable, versioned files contain preferences only, never user or organisation data. */
export function exportShortcuts(preferences: ShortcutPreferences): string {
  return JSON.stringify({ version: 1, bindings: validatePreferences(preferences) }, null, 2);
}
export function importShortcuts(text: string): ShortcutPreferences {
  if (text.length > 65536) throw new Error("Shortcut file is too large.");
  const value: unknown = JSON.parse(text);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("version" in value) ||
    value.version !== 1 ||
    !("bindings" in value)
  ) {
    throw new Error("Unsupported shortcut file format.");
  }
  return validatePreferences(value.bindings);
}
export function resetCategory(
  preferences: ShortcutPreferences,
  category: string,
): ShortcutPreferences {
  const next = { ...preferences };
  for (const action of SHORTCUT_ACTIONS) if (action.category === category) delete next[action.id];
  return validatePreferences(next);
}
