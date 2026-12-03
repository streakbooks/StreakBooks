import { describe, expect, it } from "vitest";
import { resolveWorkspaceMode, workspaceSidebarVisibilityClass } from "@/lib/workspace-mode";

describe("route-aware workspace mode", () => {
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
    "/contacts/new",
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
