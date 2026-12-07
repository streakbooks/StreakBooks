import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { activeWorkflowEntry, groupWorkflowEntries, type GlobalNavMenu } from "@/lib/nav";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";

export function WorkflowMenuEntries({
  menu,
  pathname,
  compact = false,
  onFollow,
}: {
  menu: GlobalNavMenu;
  pathname: string;
  compact?: boolean;
  onFollow?: () => void;
}) {
  const groups = groupWorkflowEntries(menu.id, menu.entries);
  const current = activeWorkflowEntry(pathname, menu.entries);
  const [expanded, setExpanded] = useState<string | null>(null);
  const nested = menu.entries.length > 7 && groups.length > 1;
  return (
    <>
      {groups.map(({ label, entries }, index) => {
        const selected = entries.some((entry) => entry.to === current);
        const links = entries.map((entry) => (
          <DropdownMenuItem key={entry.to} asChild>
            <Link
              to={entry.to}
              aria-current={current === entry.to ? "page" : undefined}
              className="min-h-9 gap-2 aria-[current=page]:font-semibold"
              onClick={onFollow}
            >
              {entry.label}
            </Link>
          </DropdownMenuItem>
        ));
        if (!nested || !label || entries.length === 1)
          return (
            <div key={label ?? "overview"}>
              {index > 0 && !nested && <DropdownMenuSeparator />}
              {!nested && label && (
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {label}
                </DropdownMenuLabel>
              )}
              {links}
            </div>
          );
        const title = (
          <span className={selected ? "font-semibold text-primary" : undefined}>{label}</span>
        );
        if (compact)
          return (
            <div key={label}>
              <DropdownMenuItem
                className="min-h-10"
                aria-expanded={expanded === label}
                onSelect={(event) => {
                  event.preventDefault();
                  setExpanded(expanded === label ? null : label);
                }}
              >
                {title}
                <ChevronDown
                  aria-hidden
                  className={expanded === label ? "ml-auto rotate-180" : "ml-auto"}
                />
              </DropdownMenuItem>
              {expanded === label && (
                <div role="group" aria-label={label} className="ml-3 border-l pl-1">
                  {links}
                </div>
              )}
            </div>
          );
        return (
          <DropdownMenuSub key={label}>
            <DropdownMenuSubTrigger className="min-h-9">{title}</DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent
                sideOffset={4}
                collisionPadding={12}
                className="max-h-[min(70vh,var(--radix-dropdown-menu-content-available-height))] min-w-56 overflow-y-auto"
              >
                {links}
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        );
      })}
    </>
  );
}
