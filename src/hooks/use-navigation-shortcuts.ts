import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useShortcutPreferences } from "./use-keyboard-shortcuts";
import { useCan } from "@/hooks/use-can";
import { NAVIGATION_SHORTCUTS } from "@/lib/shortcuts/navigation-actions";
import { canUseNavigationShortcut } from "@/lib/shortcuts/navigation-catalog";
import { effectiveBindings } from "@/lib/shortcuts/keybindings";
import { registerShortcut } from "@/lib/shortcuts/dispatcher";

export function useNavigationShortcuts(
  userId: string,
  enabled: boolean,
  requisitionsEnabled: boolean,
) {
  const query = useShortcutPreferences(userId);
  const { can, ready } = useCan();
  const navigate = useNavigate();
  useEffect(() => {
    if (!enabled || !ready || !query.isSuccess || query.data.invalid) return;
    const cleanups = NAVIGATION_SHORTCUTS.flatMap((action) => {
      const bindings = effectiveBindings(query.data.value, action.id);
      if (!bindings.length || !canUseNavigationShortcut(action, can, requisitionsEnabled))
        return [];
      return [
        registerShortcut({
          id: action.id,
          bindings,
          available: () => canUseNavigationShortcut(action, can, requisitionsEnabled),
          execute: () => {
            void navigate({ to: action.path as never });
          },
        }),
      ];
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [enabled, requisitionsEnabled, ready, can, navigate, query.isSuccess, query.data]);
}
