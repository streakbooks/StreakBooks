/** Route-level shell mode shared by every authenticated module. */
export type WorkspaceMode = "workspace" | "transaction";
export type NavigationLayout = "sidebar" | "top";

/** Sidebar visibility policy consumed by the authenticated shell and browser fixture. */
export function workspaceSidebarVisibilityClass(
  mode: WorkspaceMode,
  navigationLayout: NavigationLayout = "sidebar",
) {
  return mode === "transaction" || navigationLayout === "top" ? "hidden" : "hidden lg:flex";
}

const transactionRoutePatterns = [
  /(?:^|\/)(?:new|edit|create)(?:\/|$)/i,
  /\.(?:new|edit)(?:\/|$)/i,
  /(?:^|\/)import$/i,
  /\/banking\/(?:receive-money|spend-money|transfers\/new|money-documents\/new|journal\/new)$/i,
  /\/banking\/reconcile$/i,
  /\/accounting\/journals\/new$/i,
  /\/accounting\/journals\/drafts\/[^/]+$/i,
  /\/purchases\/payments\/batch$/i,
  /\/fixed-assets\/new$/i,
];

/**
 * Transaction and dedicated entry routes use the full-width shell. Search-driven
 * entry states are included for routes that intentionally host a list and form.
 */
export function resolveWorkspaceMode(pathname: string, search = ""): WorkspaceMode {
  if (transactionRoutePatterns.some((pattern) => pattern.test(pathname))) return "transaction";
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("create") === "true" || params.get("mode") === "edit") return "transaction";
  return "workspace";
}
