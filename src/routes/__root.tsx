// ============= Full file contents =============

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportRuntimeError } from "../lib/runtime-error-reporting";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import { AdvisorPublicSessionProvider } from "@/components/advisors/AdvisorPublicSessionProvider";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { STREAKBOOKS_BRAND } from "@/lib/brand-identity";
import {
  hideRecoveryStatus,
  isStaleChunkError,
  reloadOnceForStaleChunk,
  useRecoveryStatus,
} from "@/lib/recovery";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

// After a new deploy, an open tab may request page files that no longer exist.
// Reload once to fetch the fresh version instead of showing a blank screen;
// the recovery status tells the user the app is fixing itself.
function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    hideRecoveryStatus();
    if (isStaleChunkError(error) && reloadOnceForStaleChunk()) return;
    reportRuntimeError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "StreakBooks — Cloud Accounting" },
      {
        name: "description",
        content: "StreakBooks is a cloud accounting platform for small businesses and accountants.",
      },
      { property: "og:title", content: "StreakBooks — Cloud Accounting" },
      {
        property: "og:description",
        content: "StreakBooks is a cloud accounting platform for small businesses and accountants.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://streakbooks.com/" },
      { property: "og:image", content: `https://streakbooks.com${STREAKBOOKS_BRAND.logoSrc}` },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    // Apply the saved theme before first paint so dark mode never flashes light.
    scripts: [{ children: THEME_INIT_SCRIPT }],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: STREAKBOOKS_BRAND.logoSrc, type: "image/png" },
      { rel: "apple-touch-icon", href: STREAKBOOKS_BRAND.logoSrc },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  // Hold the recovery status up after an automatic stale-asset reload.
  useRecoveryStatus();

  // Single app-wide auth listener: re-run route guards on identity changes.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      // TOKEN_REFRESHED keeps serverFn bearer tokens aligned after session refresh.
      if (
        event !== "SIGNED_IN" &&
        event !== "SIGNED_OUT" &&
        event !== "USER_UPDATED" &&
        event !== "TOKEN_REFRESHED"
      ) {
        return;
      }
      if (event === "SIGNED_OUT") queryClient.clear();
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient, router]);

  useEffect(() => {
    const onPreloadError = (e: Event) => {
      if (reloadOnceForStaleChunk()) e.preventDefault();
    };
    window.addEventListener("vite:preloadError", onPreloadError);
    return () => window.removeEventListener("vite:preloadError", onPreloadError);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <AdvisorPublicSessionProvider>
        <Outlet />
      </AdvisorPublicSessionProvider>
      <Toaster />
    </QueryClientProvider>
  );
}
