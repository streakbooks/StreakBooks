import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CREATE_ACTIONS } from "@/lib/create-new/registry";
import {
  resolveWorkspaceMode,
  resolveWorkspaceProfile,
  workspaceSidebarVisibilityClass,
} from "@/lib/workspace-mode";

const registeredTransactionRoutes = [
  ...readFileSync(new URL("../routeTree.gen.ts", import.meta.url), "utf8").matchAll(
    /\bfullPath:\s*'([^']+)'/g,
  ),
]
  .map((match) => match[1]!)
  .filter((pathname) => /(?:^|\/)(?:new|edit|create)(?:\/|$)/i.test(pathname));
const registeredRoutePaths = new Set(
  [
    ...readFileSync(new URL("../routeTree.gen.ts", import.meta.url), "utf8").matchAll(
      /\bfullPath:\s*'([^']+)'/g,
    ),
  ].map((match) => match[1]!),
);

describe("route-aware workspace mode", () => {
  it.each(CREATE_ACTIONS.filter((action) => action.route))(
    "keeps the $id Create New destination registered in the router",
    (action) => {
      expect(registeredRoutePaths.has(action.route!)).toBe(true);
    },
  );

  it.each(registeredTransactionRoutes)(
    "classifies every registered entry route as a transaction workspace: %s",
    (pathname) => {
      expect(resolveWorkspaceMode(pathname)).toBe("transaction");
    },
  );

  it.each(registeredTransactionRoutes)(
    "assigns every registered entry route a constrained workspace profile: %s",
    (pathname) => {
      expect(resolveWorkspaceProfile(pathname)).not.toBe("fluid");
    },
  );

  it.each([
    "/sales/invoices/new",
    "/sales/invoices/inv-123/edit",
    "/purchases/bills/new",
    "/accounting/journals/new",
    "/accounting/journals/drafts/draft-123",
    "/banking/import",
    "/banking/reconcile",
    "/contacts/import",
    "/banking/receive-money",
    "/banking/transfers/new",
    "/purchases/payments/batch",
    "/purchases/requisitions/new",
    "/products-services/new",
    "/expense-management/my-expenses/new",
    "/contacts/new",
    "/documents/upload",
  ])("uses transaction mode for entry route %s", (pathname) => {
    expect(resolveWorkspaceMode(pathname)).toBe("transaction");
  });

  it("recognizes create states hosted by a list route", () => {
    expect(resolveWorkspaceMode("/expense-management/claims", "?create=true")).toBe("transaction");
  });

  it("hides the desktop sidebar in transaction mode and restores it in workspace mode", () => {
    expect(workspaceSidebarVisibilityClass("transaction")).toBe("hidden");
    expect(workspaceSidebarVisibilityClass("workspace")).toBe("hidden lg:flex");
  });

  it("keeps the sidebar hidden at desktop widths when top navigation is selected", () => {
    expect(workspaceSidebarVisibilityClass("workspace", "top")).toBe("hidden");
    expect(workspaceSidebarVisibilityClass("transaction", "top")).toBe("hidden");
  });

  it.each([
    ["/sales/invoices/new", "wide"],
    ["/purchases/bills/new", "wide"],
    ["/accounting/journals/new", "wide"],
    ["/products-services/new", "focused"],
    ["/contacts/new", "focused"],
    ["/documents/upload", "split-pane"],
    ["/contacts/import", "split-pane"],
    ["/expense-management/claims/new", "standard"],
    ["/sales/invoices", "fluid"],
    ["/sales/invoices/inv-123", "fluid"],
    ["/purchases/bills", "fluid"],
  ] as const)("assigns the %s route to the %s workspace profile", (pathname, profile) => {
    expect(resolveWorkspaceProfile(pathname)).toBe(profile);
  });

  it("assigns a standard profile to a search-driven create state", () => {
    expect(resolveWorkspaceProfile("/expense-management/claims", "create=true")).toBe("standard");
  });

  it.each(CREATE_ACTIONS.filter((action) => action.availability === "ready"))(
    "inherits the registered profile for the $id Create New workflow",
    (action) => {
      expect(action.workspaceProfile).toBeTruthy();
      if (!action.route) return;
      const search = ["account", "project"].includes(action.id) ? "create=true" : "";
      if (resolveWorkspaceMode(action.route, search) === "transaction") {
        expect(resolveWorkspaceProfile(action.route, search)).toBe(action.workspaceProfile);
      }
    },
  );

  it.each([
    "/",
    "/sales/invoices",
    "/purchases/bills",
    "/banking/transactions",
    "/accounting/journals/drafts",
    "/imports",
    "/reports",
    "/settings",
    "/sales/invoices/inv-123",
  ])("keeps workspace mode for overview route %s", (pathname) => {
    expect(resolveWorkspaceMode(pathname)).toBe("workspace");
  });
});
