import { matchesShortcut, type ShortcutId } from "./keybindings";

type Registration = {
  id: ShortcutId;
  bindings: readonly string[];
  available: () => boolean;
  execute: () => void;
};
const registrations = new Set<Registration>();
function dispatch(event: KeyboardEvent) {
  const matches = [...registrations].filter(
    (action) => action.available() && matchesShortcut(event, action.bindings),
  );
  // Ambiguous runtime registrations fail closed instead of executing multiple handlers.
  if (matches.length !== 1) return;
  event.preventDefault();
  matches[0]!.execute();
}
export function registerShortcut(registration: Registration): () => void {
  if (registrations.size === 0) window.addEventListener("keydown", dispatch);
  registrations.add(registration);
  return () => {
    registrations.delete(registration);
    if (registrations.size === 0) window.removeEventListener("keydown", dispatch);
  };
}
