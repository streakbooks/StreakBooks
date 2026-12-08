import { GLOBAL_NAV_MENUS, navItems } from "@/lib/nav";
import type { Permission } from "@/lib/permissions";
import { buildNavigationShortcuts } from "./navigation-catalog";

export const NAVIGATION_SHORTCUTS = buildNavigationShortcuts<Permission>(
  navItems,
  GLOBAL_NAV_MENUS,
);
