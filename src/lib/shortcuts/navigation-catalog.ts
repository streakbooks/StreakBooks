export type NavigationItem<P extends string> = {
  label: string;
  to: string;
  permission?: P;
  description?: string;
};
export type NavigationMenu<P extends string> = {
  label: string;
  permission?: P;
  entries: readonly NavigationItem<P>[];
};
export type NavigationShortcut<P extends string> = {
  id: `navigation.route:${string}`;
  category: string;
  label: string;
  description: string;
  defaults: readonly string[];
  path: string;
  permissionSets: P[][];
};

// Unrestricted administrative, firm and portal routes require a separate audit.
const publicWorkspacePaths = new Set(["/", "/help", "/notifications"]);

export function buildNavigationShortcuts<P extends string>(
  items: readonly NavigationItem<P>[],
  menus: readonly NavigationMenu<P>[],
): NavigationShortcut<P>[] {
  const result = new Map<string, NavigationShortcut<P>>();
  const roots = new Map(items.map((item) => [item.to, item]));
  const menuPaths = new Set(menus.flatMap((menu) => menu.entries.map((entry) => entry.to)));
  function add(item: NavigationItem<P>, category: string, parentPermission?: P) {
    if (!item.to.startsWith("/") || item.to.startsWith("//")) return;
    const root = roots.get(item.to);
    const permissions = Array.from(
      new Set(
        [parentPermission, item.permission, root?.permission].filter(
          (permission): permission is P => permission !== undefined,
        ),
      ),
    );
    if (!permissions.length && !publicWorkspacePaths.has(item.to)) return;
    const existing = result.get(item.to);
    if (existing) {
      existing.permissionSets.push(permissions);
      return;
    }
    result.set(item.to, {
      id: `navigation.route:${item.to}`,
      category,
      label: `Go to ${item.label}`,
      description: root?.description ?? item.description ?? `Open ${category}: ${item.label}.`,
      defaults: [],
      path: item.to,
      permissionSets: [permissions],
    });
  }
  for (const menu of menus) {
    for (const entry of menu.entries) add(entry, menu.label, menu.permission);
  }
  for (const item of items) {
    if (!menuPaths.has(item.to)) add(item, item.label);
  }
  return [...result.values()];
}

export function canUseNavigationShortcut<P extends string>(
  action: NavigationShortcut<P>,
  can: (permission: P) => boolean,
  requisitionsEnabled = false,
): boolean {
  if (action.path === "/purchases/requisitions" && !requisitionsEnabled) return false;
  return action.permissionSets.some((permissions) => permissions.every(can));
}
