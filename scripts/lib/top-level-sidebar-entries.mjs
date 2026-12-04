const ENTRY_PATTERN = /\{\s*label:\s*"([^"]+)",\s*to:\s*"([^"]+)",/g;
const NAV_ITEMS_DECLARATION = "export const navItems: NavItem[] = [";

/** Parse only the flat sidebar inventory; grouped flyout entries are separate navigation. */
export function parseTopLevelSidebarEntries(source) {
  const declarationStart = source.indexOf(NAV_ITEMS_DECLARATION);
  if (declarationStart < 0) {
    throw new Error("Could not find the top-level navItems declaration");
  }

  const contentStart = declarationStart + NAV_ITEMS_DECLARATION.length;
  const declarationEnd = source.indexOf("\n];", contentStart);
  if (declarationEnd < 0) {
    throw new Error("Could not find the end of the top-level navItems declaration");
  }

  return [...source.slice(contentStart, declarationEnd).matchAll(ENTRY_PATTERN)].map((match) => ({
    label: match[1],
    href: match[2],
  }));
}
