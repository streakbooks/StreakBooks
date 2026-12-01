import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, LogOut, ShieldCheck } from "lucide-react";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import { locateAdminPage, visibleAreas } from "@/lib/platform/admin-areas";
import { PlatformAreaHeader, PlatformSidebarNav } from "@/components/platform/PlatformAreaNav";
import { PlatformSearch } from "@/components/platform/PlatformSearch";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/platform")({
  component: PlatformLayout,
  head: () => ({ meta: [{ title: "Platform Control Centre — StreakBooks" }] }),
});

function PlatformLayout() {
  const load = useServerFn(getPlatformContext);
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => load(),
    retry: false,
    staleTime: 30000,
  });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });

  if (query.isPending) {
    return (
      <main className="grid min-h-screen place-items-center gap-3 bg-background" role="status">
        <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
          <ShieldCheck className="size-5" />
        </span>
        <span className="text-sm text-muted-foreground">Verifying secure platform access…</span>
      </main>
    );
  }

  if (query.isError) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-8">
        <ShieldCheck className="size-10 text-primary" />
        <h1 className="text-2xl font-semibold">Platform access required</h1>
        <QueryErrorState queries={[query]} title="Could not verify platform access" />
        <p className="text-sm text-muted-foreground">
          Platform staff must enroll an authenticator in Profile → Security and complete
          verification. Business roles do not grant access to this console.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/profile" className="text-primary underline">
            Open Profile and Security
          </Link>
          <Link
            to="/auth/mfa"
            search={{ redirect: "/platform" }}
            className="text-primary underline"
          >
            Verify MFA
          </Link>
        </div>
      </main>
    );
  }

  const areas = visibleAreas(query.data.permissions);
  const located = locateAdminPage({ pathname, search });
  const activeArea = located ? areas.find((area) => area.id === located.area.id) : undefined;
  const activePage = activeArea?.pages.find((page) => page.id === located?.page.id);

  return (
    <div className="min-h-screen bg-muted/30 text-foreground">
      <a className="skip-link" href="#platform-main">
        Skip to platform content
      </a>

      <aside className="border-b bg-sidebar text-sidebar-foreground lg:fixed lg:inset-y-0 lg:z-30 lg:flex lg:w-[272px] lg:flex-col lg:border-b-0 lg:border-r lg:border-sidebar-border">
        <div className="flex items-center gap-3 border-b border-sidebar-border px-5 py-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-sm">
            SB
          </span>
          <div className="min-w-0">
            <strong className="block truncate text-sm tracking-tight">StreakBooks</strong>
            <span className="mt-0.5 block text-[11px] font-medium uppercase tracking-[0.14em] text-sidebar-foreground/55">
              Platform control centre
            </span>
          </div>
        </div>

        <div className="hidden px-4 pb-3 pt-5 lg:block">
          <div className="rounded-xl border border-sidebar-border bg-sidebar-accent/40 px-3 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <span className="size-2 rounded-full bg-emerald-500" />
              Secure administration
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-sidebar-foreground/60">
              Manage platform access, product capabilities and customer operations.
            </p>
          </div>
        </div>

        <PlatformSidebarNav areas={areas} activeAreaId={activeArea?.id} />

        <div className="hidden border-t border-sidebar-border p-4 lg:block">
          <p className="text-[11px] leading-relaxed text-sidebar-foreground/50">
            Platform privileges are separate from customer organisation roles.
          </p>
        </div>
      </aside>

      <div className="min-w-0 lg:pl-[272px]">
        <header className="sticky top-0 z-20 flex min-h-[68px] flex-wrap items-center justify-between gap-3 border-b bg-card/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 md:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <div className="hidden size-9 place-items-center rounded-lg bg-primary/10 text-primary sm:grid">
              <ShieldCheck className="size-[18px]" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">Platform administration</p>
              <p className="text-xs text-muted-foreground">
                MFA verified · {query.data.role.replaceAll("_", " ")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PlatformSearch context={query.data} />
            <Link
              to="/"
              className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:flex"
            >
              <ArrowLeft className="size-3.5" /> Workspace
            </Link>
            <Link
              to="/profile"
              className="rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Profile
            </Link>
            <Button
              size="sm"
              variant="outline"
              className="h-9 gap-2"
              onClick={async () => {
                await cache.cancelQueries();
                cache.clear();
                await supabase.auth.signOut();
                window.location.assign("/auth");
              }}
            >
              <LogOut className="size-4" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        <main
          id="platform-main"
          tabIndex={-1}
          className="mx-auto max-w-[1680px] space-y-6 p-4 outline-none md:p-7 xl:p-8"
        >
          {activeArea ? <PlatformAreaHeader area={activeArea} activePage={activePage} /> : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
