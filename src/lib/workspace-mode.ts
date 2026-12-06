import { CREATE_ACTIONS } from "@/lib/create-new/registry";

/** Route-level shell mode shared by every authenticated module. */
export type WorkspaceMode = "workspace" | "transaction";
export type NavigationLayout = "sidebar" | "top";
export type WorkspaceProfile = "fluid" | "wide" | "standard" | "focused" | "split-pane";

/**
 * Route-aware width profile for shared creation and editing workspaces.
 * New/edit routes inherit a profile from their workflow path without requiring
 * each entry point (Create New, lists, or deep links) to pass layout flags.
 */
export function resolveWorkspaceProfile(pathname: string, search = ""): WorkspaceProfile {
  if (resolveWorkspaceMode(pathname, search) !== "transaction") return "fluid";
  const path = pathname.toLowerCase();
  const registeredProfile = CREATE_ACTIONS.find(
    (action) => action.route?.toLowerCase() === path,
  )?.workspaceProfile;
  if (registeredProfile) return registeredProfile;
  if (/(?:document|upload|inbox|capture|import)/.test(path)) return "split-pane";
  if (
    /(?:^|\/)(?:contacts|products-services|fixed-assets)\/(?:new|[^/]+\/edit)(?:\/|$)/.test(path) ||
    /(?:^|\/)projects(?:\/|$)/.test(path)
  ) {
    return "focused";
  }
  if (
    /(?:invoice|quote|credit-note|bill|order|journal|spend-money|receive-money|transfer|payment|receipt|requisition|reconcile)/.test(
      path,
    )
  ) {
    return "wide";
  }
  if (/(?:^|\/)(?:new|edit|create)(?:\/|$)|\.(?:new|edit)(?:\/|$)/.test(path)) {
    return "standard";
  }
  return "standard";
}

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
  /\/documents\/(?:upload|inbox)$/i,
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
