import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { effectiveBindings, matchesShortcut, type ShortcutId } from "@/lib/shortcuts/keybindings";
import { getShortcutPreferences } from "@/lib/shortcuts/preferences.functions";

export const shortcutQueryKey = (userId: string | undefined) => ["keyboard-shortcuts", userId] as const;
export function useShortcutPreferences(userId: string | undefined) {
  const fetch = useServerFn(getShortcutPreferences);
  return useQuery({
    queryKey: shortcutQueryKey(userId),
    queryFn: () => fetch({ data: {} }),
    enabled: Boolean(userId),
  });
}

export function useKeyboardShortcut(
  userId: string | undefined,
  id: ShortcutId,
  handler: () => void,
  enabled = true,
) {
  const query = useShortcutPreferences(userId);
  const bindings = query.isSuccess ? effectiveBindings(query.data, id) : [];
  useEffect(() => {
    if (!enabled || !userId || !query.isSuccess) return;
    function onKey(event: KeyboardEvent) {
      if (!matchesShortcut(event, effectiveBindings(query.data ?? {}, id))) return;
      event.preventDefault();
      handler();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, userId, id, handler, query.data, query.isSuccess]);
  return bindings;
}
