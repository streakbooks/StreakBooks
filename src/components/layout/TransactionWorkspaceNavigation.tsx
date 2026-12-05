import { ChevronDown } from "lucide-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { StreakBooksBrand } from "@/components/brand/StreakBooksBrand";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { visiblePrimaryNavigation, navItems, groupWorkspaceItems } from "@/lib/nav";
import { activeNavItem } from "@/lib/nav-active";
import { useCan } from "@/hooks/use-can";

const TRANSACTION_MENU_IDS = ["home", "banking", "sales", "purchases", "accounting", "reporting"];

/** Shared transaction-mode navigation, also used by route-level browser fixtures. */
export function TransactionWorkspaceNavigation() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { can } = useCan();
  const current = activeNavItem(pathname)?.label ?? "Workspaces";
  const modules = visiblePrimaryNavigation(can)
    .filter((menu) => TRANSACTION_MENU_IDS.includes(menu.id))
    .map((menu) => ({ label: menu.label, to: menu.entries[0]?.to ?? "/" }));

  return (
    <>
      <StreakBooksBrand toHome className="mr-1 max-[480px]:hidden" />
      <StreakBooksBrand toHome collapsed className="mr-1 hidden max-[480px]:inline-flex" />
      <nav
        aria-label="Transaction modules"
        className="hidden min-w-0 items-center gap-1 min-[1440px]:flex"
      >
        {modules.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            aria-current={
              (
                item.to === "/"
                  ? pathname === "/"
                  : pathname === item.to || pathname.startsWith(item.to + "/")
              )
                ? "page"
                : undefined
            }
            className="rounded-md px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="min-[1440px]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-10 shrink-0 gap-2 px-3"
              aria-label="Open module menu"
            >
              {current}
              <ChevronDown className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-[min(70vh,32rem)] w-64 overflow-y-auto"
          >
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {groupWorkspaceItems(
              navItems.filter((item) => !item.permission || can(item.permission)),
            ).map((group, index) => (
              <div key={group.id}>
                {index > 0 && <DropdownMenuSeparator />}
                {group.label && (
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    {group.label}
                  </DropdownMenuLabel>
                )}
                {group.entries.map((item) => (
                  <DropdownMenuItem key={item.to} asChild>
                    <Link
                      to={item.to}
                      {...(item.to === "/settings" ? { search: { section: "overview" } } : {})}
                      className="gap-2"
                    >
                      <item.icon className="size-4" aria-hidden />
                      <span>{item.label}</span>
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
