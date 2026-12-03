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
import { navItems } from "@/lib/nav";
import { activeNavItem } from "@/lib/nav-active";

const modules = [
  { label: "Home", to: "/" },
  { label: "Banking", to: "/banking" },
  { label: "Sales", to: "/sales" },
  { label: "Purchases", to: "/purchases" },
  { label: "Accounting", to: "/accounting" },
  { label: "Reports", to: "/reports" },
] as const;

/** Shared transaction-mode navigation, also used by route-level browser fixtures. */
export function TransactionWorkspaceNavigation() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const current = activeNavItem(pathname)?.label ?? "Workspaces";

  return (
    <>
      <StreakBooksBrand toHome className="mr-1 max-[480px]:hidden" />
      <StreakBooksBrand toHome collapsed className="mr-1 hidden max-[480px]:inline-flex" />
      <nav\n        aria-label="Transaction modules"\n        className="hidden min-w-0 items-center gap-1 min-[1440px]:flex"\n      >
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
            {navItems.map((item) => (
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
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
