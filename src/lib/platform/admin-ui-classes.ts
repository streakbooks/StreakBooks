import { cn } from "@/lib/utils";

/** Class for a record tab rendered as a native link (pass aria-current yourself). */
export function recordTabClass(active: boolean): string {
  return cn(
    "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "border-primary font-semibold text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground",
  );
}
