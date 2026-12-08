import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { effectiveBindings, type ShortcutId } from "@/lib/shortcuts/keybindings";
import { getShortcutPreferences } from "@/lib/shortcuts/preferences.functions";
import { registerShortcut } from "@/lib/shortcuts/dispatcher";

export const shortcutQueryKey = (userId: string | undefined) =>
  ["keyboard-shortcuts", userId] as const;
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
  // The optional-user command palette also appears in standalone record workspaces.
  // Only its read-only search action retains defaults without a preference identity.
  const standaloneSearch = !userId && id === "global.search";
  const bindings = standaloneSearch
    ? effectiveBindings({}, id)
    : query.isSuccess && !query.data.invalid
      ? effectiveBindings(query.data.value, id)
      : [];
  useEffect(() => {
    if (!enabled) return;
    if (!standaloneSearch && (!userId || !query.isSuccess || query.data.invalid)) return;
    return registerShortcut({
      id,
      bindings: effectiveBindings(standaloneSearch ? {} : (query.data?.value ?? {}), id),
      available: () => true,
      execute: handler,
    });
  }, [enabled, userId, id, handler, query.data, query.isSuccess, standaloneSearch]);
  return bindings;
}
