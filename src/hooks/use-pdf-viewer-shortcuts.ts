import { useEffect } from "react";
import { useShortcutPreferences } from "./use-keyboard-shortcuts";
import { effectiveBindings } from "@/lib/shortcuts/keybindings";
import { registerShortcut } from "@/lib/shortcuts/dispatcher";
import { PDF_VIEWER_SHORTCUTS, pdfShortcutTarget } from "@/lib/shortcuts/pdf-viewer-actions";

/** Use the existing conflict-aware registry and user preferences, never a second dispatcher. */
export function usePdfViewerShortcuts(userId: string, enabled: boolean) {
  const query = useShortcutPreferences(userId);
  useEffect(() => {
    if (!enabled || !query.isSuccess || query.data.invalid) return;
    const cleanups = PDF_VIEWER_SHORTCUTS.map((action) =>
      registerShortcut({
        id: action.id,
        bindings: effectiveBindings(query.data.value, action.id),
        available: () => Boolean(pdfShortcutTarget(action.id)),
        execute: () => {
          const target = pdfShortcutTarget(action.id);
          if (action.id === "pdf.find") target?.focus();
          else target?.click();
        },
      }),
    );
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [enabled, query.isSuccess, query.data]);
}
