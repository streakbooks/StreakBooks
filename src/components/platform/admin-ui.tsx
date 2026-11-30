import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared building blocks for Platform Admin record pages, so every detail page uses the same
 * fact grid, section rhythm and tab strip. Pages compose these inside RecordWorkspace.
 */

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

export function FactGrid({ children, columns = 4 }: { children: ReactNode; columns?: 3 | 4 }) {
  return (
    <dl
      className={cn(
        "grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2",
        columns === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3",
      )}
    >
      {children}
    </dl>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3" aria-label={title}>
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? (
            <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

/** Class for a record tab rendered as a native link (pass aria-current yourself). */
export function recordTabClass(active: boolean): string {
  return cn(
    "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "border-primary font-semibold text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground",
  );
}

export function RecordTabs({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b">
      {children}
    </nav>
  );
}

/** A small inline count or note, e.g. "3 excluded". */
export function Pill({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "warning" | "danger";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "warning" && "bg-warning-soft text-warning-ink",
        tone === "danger" && "bg-destructive-soft text-destructive-ink",
      )}
    >
      {children}
    </span>
  );
}
