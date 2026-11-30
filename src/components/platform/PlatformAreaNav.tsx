import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  Activity,
  BarChart3,
  Blocks,
  Building2,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  ReceiptText,
  Settings2,
  Tags,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AdminArea, AdminPage, AdminTarget } from "@/lib/platform/admin-areas";

const areaIcons: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  product: Blocks,
  commercial: Tags,
  subscriptions: CreditCard,
  customers: Building2,
  entitlements: KeyRound,
  billing: ReceiptText,
  analytics: BarChart3,
  operations: Activity,
  settings: Settings2,
};

/** A native link to an admin page, so pages open in new tabs and survive reloads. */
export function AdminTargetLink({
  target,
  className,
  current,
  children,
}: {
  target: AdminTarget;
  className: string;
  current: boolean;
  children: ReactNode;
}) {
  const shared = { className, "aria-current": current ? ("page" as const) : undefined };
  switch (target.kind) {
    case "section":
      return (
        <Link to="/platform" search={{ section: target.section }} {...shared}>
          {children}
        </Link>
      );
    case "billing":
      return (
        <Link to="/platform/billing" search={{ view: target.view }} {...shared}>
          {children}
        </Link>
      );
    case "ops":
      return (
        <Link to="/platform/operations" search={{ module: target.module }} {...shared}>
          {children}
        </Link>
      );
    case "automation":
      return (
        <Link to="/platform/automation" search={{ module: target.module }} {...shared}>
          {children}
        </Link>
      );
    case "subscriptions":
      return (
        <Link to="/platform/subscriptions" {...shared}>
          {children}
        </Link>
      );
  }
}

/** Sidebar: one entry per area, opening the area's first page the user may see. */
export function PlatformSidebarNav({
  areas,
  activeAreaId,
}: {
  areas: readonly AdminArea[];
  activeAreaId: string | undefined;
}) {
  return (
    <nav
      aria-label="Platform navigation"
      className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-1 lg:flex-col lg:overflow-y-auto"
    >
      {areas.map((area) => {
        const Icon = areaIcons[area.id] ?? Blocks;
        const active = area.id === activeAreaId;
        const first = area.pages[0];
        if (!first) return null;
        return (
          <AdminTargetLink
            key={area.id}
            target={first.target}
            current={active}
            className={`relative flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-sm before:absolute before:bottom-2 before:left-0 before:top-2 before:w-[3px] before:rounded-r-full before:bg-primary" : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"}`}
          >
            <Icon className="size-4 shrink-0 opacity-80" aria-hidden="true" />
            <span>{area.label}</span>
          </AdminTargetLink>
        );
      })}
    </nav>
  );
}

/**
 * Area context and page tabs shown above every admin page. The page itself owns
 * the h1, so the area name is an eyebrow rather than a competing heading.
 */
export function PlatformAreaHeader({
  area,
  activePage,
}: {
  area: AdminArea;
  activePage: AdminPage | undefined;
}) {
  return (
    <div className="space-y-3 border-b pb-3">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {area.label}
      </p>
      {area.pages.length > 1 ? (
        <nav aria-label={`${area.label} pages`} className="-mb-px flex gap-1 overflow-x-auto">
          {area.pages.map((page) => {
            const active = page.id === activePage?.id;
            return (
              <AdminTargetLink
                key={page.id}
                target={page.target}
                current={active}
                className={`shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
              >
                {page.label}
              </AdminTargetLink>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
