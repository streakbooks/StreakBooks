import { useEffect, useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  Building2,
  Check,
  ChevronsUpDown,
  CreditCard,
  FileSpreadsheet,
  Grid2X2,
  Landmark,
  LifeBuoy,
  Loader2,
  MapPin,
  PlugZap,
  Plus,
  Search,
  Settings,
  Star,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import { companyContextKey, useActiveCompany } from "@/hooks/use-active-company";
import { openDemoCompany, setActiveCompany } from "@/lib/company.functions";
import { friendlyAuthError, initialsFrom } from "@/lib/auth-helpers";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useCan } from "@/hooks/use-can";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** Square initials avatar for an organisation (brand-tinted, never a fake logo). */
export function CompanyAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md bg-sidebar-primary/20 text-xs font-semibold text-sidebar-primary",
        className,
      )}
    >
      {initialsFrom(name)}
    </span>
  );
}

/**
 * Organisation switcher. Lives at the top of the sidebar (and mobile drawer): initials avatar,
 * organisation name, a "Demo" badge for the Demo Company, and the list of organisations.
 * `collapsed` shows the avatar only.
 */
export function CompanySwitcher({
  collapsed = false,
  compact = false,
  userId,
  transactionMode = false,
}: {
  collapsed?: boolean;
  compact?: boolean;
  userId: string;
  transactionMode?: boolean;
}) {
  const { data, company, isPending, isError, error, refetch } = useActiveCompany();
  const switchCompany = useServerFn(setActiveCompany);
  const openDemo = useServerFn(openDemoCompany);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [showAllCompanies, setShowAllCompanies] = useState(false);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const { can } = useCan();
  const recentKey = `streakbooks-company-recents:${userId}`;
  const favoritesKey = `streakbooks-company-favorites:${userId}`;

  async function leaveTransactionWorkspace() {
    if (!transactionMode || router.state.location.pathname === "/") return;

    const currentPath = router.state.location.pathname;
    try {
      await navigate({ to: "/", replace: true });
    } catch (error) {
      if (router.state.location.pathname === currentPath) {
        throw new Error("COMPANY_SWITCH_CANCELLED");
      }
      throw error;
    }
    if (router.state.location.pathname === currentPath) {
      throw new Error("COMPANY_SWITCH_CANCELLED");
    }
  }

  useEffect(() => {
    const readIds = (key: string): string[] => {
      try {
        const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
        return Array.isArray(value)
          ? value.filter((id): id is string => typeof id === "string").slice(0, 20)
          : [];
      } catch {
        return [];
      }
    };
    setRecentIds(readIds(recentKey));
    setFavoriteIds(readIds(favoritesKey));
  }, [favoritesKey, recentKey]);

  const switchMutation = useMutation({
    mutationFn: async (companyId: string) => {
      setBusyId(companyId);
      await leaveTransactionWorkspace();
      const nextRecentIds = [companyId, ...recentIds.filter((id) => id !== companyId)].slice(0, 12);
      setRecentIds(nextRecentIds);
      try {
        window.localStorage.setItem(recentKey, JSON.stringify(nextRecentIds));
      } catch {
        /* Browsers may disable local storage; switching must still work. */
      }
      await switchCompany({ data: { companyId } });
    },
    onSuccess: async () => {
      await queryClient.cancelQueries();
      queryClient.clear();
      await queryClient.invalidateQueries({ queryKey: companyContextKey });
      await router.invalidate();
      setOpen(false);
      toast.success("Organisation switched");
    },
    onError: (error) => {
      if (error instanceof Error && error.message === "COMPANY_SWITCH_CANCELLED") return;
      toast.error(friendlyAuthError(error));
    },
    onSettled: () => setBusyId(null),
  });

  const demoMutation = useMutation({
    mutationFn: async () => {
      await leaveTransactionWorkspace();
      return openDemo();
    },
    onSuccess: async (result) => {
      await switchCompany({ data: { companyId: result.id } });
      await queryClient.cancelQueries();
      queryClient.clear();
      await queryClient.invalidateQueries({ queryKey: companyContextKey });
      await router.invalidate();
      navigate({ to: "/", replace: true });
      setOpen(false);
      toast.success("Demo Company ready");
    },
    onError: (error) => {
      if (error instanceof Error && error.message === "COMPANY_SWITCH_CANCELLED") return;
      toast.error(friendlyAuthError(error));
    },
  });

  if (isPending) {
    return (
      <div
        className={cn(
          "mx-3 mb-3 flex h-11 items-center gap-2 rounded-md bg-sidebar-accent/60 px-2",
          compact &&
            "mx-0 mb-0 h-10 border border-border/70 bg-background px-2 pointer-coarse:h-11 pointer-coarse:min-h-11",
        )}
        role="status"
      >
        <Loader2
          className={cn(
            "size-4 animate-spin",
            compact ? "text-foreground" : "text-sidebar-foreground",
          )}
        />
        {collapsed ? null : (
          <span
            className={cn(
              "text-xs",
              compact ? "text-foreground max-[420px]:hidden" : "text-sidebar-foreground",
            )}
          >
            Loading organisations…
          </span>
        )}
      </div>
    );
  }

  if (isError) {
    if (collapsed) {
      return (
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "mx-3 mb-3 border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent",
            compact && "mx-0 mb-0 border-border text-foreground hover:bg-accent",
          )}
          aria-label="Could not load organisations. Retry"
          title="Could not load organisations. Retry"
          onClick={() => void refetch()}
        >
          Retry
        </Button>
      );
    }
    return (
      <div className={cn("mx-3 mb-3", compact && "mx-0 mb-0 max-w-64")}>
        <QueryErrorState
          queries={[{ isError, error, refetch }]}
          title="Could not load organisations"
        />
      </div>
    );
  }

  const companies = data?.companies ?? [];
  const label = company?.name ?? "Select organisation";
  const hasDemo = companies.some((c) => c.is_demo);
  const activeIsDemo = Boolean(company?.is_demo);
  const companyById = new Map(companies.map((item) => [item.id, item]));
  const query = search.trim().toLocaleLowerCase();
  const matchingCompanies = companies.filter((item) =>
    item.name.toLocaleLowerCase().includes(query),
  );
  const recentCompanies = recentIds
    .map((id) => companyById.get(id))
    .filter((item): item is (typeof companies)[number] => Boolean(item));
  const favoriteCompanies = favoriteIds
    .map((id) => companyById.get(id))
    .filter((item): item is (typeof companies)[number] => Boolean(item));
  const listedCompanies = query
    ? matchingCompanies
    : showAllCompanies
      ? companies
      : favoriteCompanies.length > 0
        ? favoriteCompanies
        : recentCompanies.length > 0
          ? recentCompanies
          : companies.slice(0, 5);

  function toggleFavorite(companyId: string) {
    setFavoriteIds((previous) => {
      const next = previous.includes(companyId)
        ? previous.filter((id) => id !== companyId)
        : [companyId, ...previous].slice(0, 20);
      try {
        window.localStorage.setItem(favoritesKey, JSON.stringify(next));
      } catch {
        /* Favorite state remains useful for this render if browser storage is unavailable. */
      }
      return next;
    });
  }

  const recentDisplayCompanies = query || showAllCompanies ? [] : recentCompanies;
  const canViewSettings = can("company.settings.edit");
  const canManageMembers = can("members.manage");
  const canViewBilling = can("billing.view") || can("billing.manage");

  function renderCompanyRows(rows: typeof companies) {
    return rows.map((item) => (
      <DropdownMenuItem
        key={item.id}
        disabled={switchMutation.isPending}
        onSelect={(event) => {
          event.preventDefault();
          if (item.id !== company?.id) switchMutation.mutate(item.id);
        }}
        className="gap-2"
      >
        <CompanyAvatar name={item.name} className="size-7 text-[10px]" />
        <span className="min-w-0 flex-1 truncate">
          {item.name}
          {item.is_demo ? " (Demo)" : ""}
        </span>
        {busyId === item.id ? (
          <Loader2 className="size-4 animate-spin" aria-label="Switching organisation" />
        ) : item.id === company?.id ? (
          <Check className="size-4 text-primary" aria-label="Current organisation" />
        ) : null}
      </DropdownMenuItem>
    ));
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Organisation: ${label}. Switch organisation`}
          title={collapsed || compact ? label : undefined}
          className={cn(
            "mx-3 mb-3 flex min-h-11 items-center gap-2.5 rounded-md border border-sidebar-border bg-sidebar-accent/40 p-1.5 text-left text-sidebar-accent-foreground outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            compact &&
              "mx-0 mb-0 h-10 w-max min-w-0 max-w-[min(24rem,40vw)] gap-1.5 border-border bg-background px-2.5 text-foreground hover:bg-accent focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:min-h-11 max-[640px]:max-w-[min(11rem,45vw)]",
            collapsed && "mx-auto w-11 justify-center",
          )}
        >
          {!compact ? <CompanyAvatar name={label} /> : null}
          {collapsed ? null : (
            <>
              <span className="min-w-0 overflow-hidden">
                <span className="block truncate whitespace-nowrap text-sm font-medium leading-tight">
                  {label}
                </span>
                {!compact ? (
                  <span className="block text-[11px] leading-tight text-sidebar-foreground/70">
                    {activeIsDemo
                      ? "Demo Company · sample data"
                      : (company?.base_currency ?? "Organisation")}
                  </span>
                ) : null}
              </span>
              {activeIsDemo && !compact ? (
                <span className="rounded bg-warning px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning-foreground">
                  Demo
                </span>
              ) : null}
              <ChevronsUpDown className="size-4 shrink-0 text-sidebar-foreground/60" aria-hidden />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(82vh,44rem)] w-[min(22rem,calc(100vw-1rem))] overflow-y-auto p-1.5"
        onCloseAutoFocus={() => {
          setSearch("");
          setShowAllCompanies(false);
        }}
      >
        <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Organisation & workspace
        </DropdownMenuLabel>
        {company ? (
          <div className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <CompanyAvatar name={company.name} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{company.name}</span>
            <Check className="size-4 shrink-0 text-primary" aria-label="Current organisation" />
          </div>
        ) : null}
        {company ? (
          <DropdownMenuCheckboxItem
            checked={favoriteIds.includes(company.id)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => toggleFavorite(company.id)}
            className="pl-8 text-xs text-muted-foreground"
          >
            <Star className="size-3.5" aria-hidden />
            Favorite this organisation
          </DropdownMenuCheckboxItem>
        ) : null}

        <DropdownMenuSeparator />
        <div className="px-1 py-1">
          <label className="sr-only" htmlFor="organisation-switcher-search">
            Search organisations
          </label>
          <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              id="organisation-switcher-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (event.target.value) setShowAllCompanies(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
              placeholder="Search organisations"
              aria-label="Search organisations"
              className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
        </div>

        {favoriteCompanies.length > 0 && !query && !showAllCompanies ? (
          <>
            <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Favorites
            </DropdownMenuLabel>
            {renderCompanyRows(favoriteCompanies)}
          </>
        ) : null}
        {!query && !showAllCompanies ? (
          <>
            <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Recent organisations
            </DropdownMenuLabel>
            {renderCompanyRows(
              recentDisplayCompanies.length > 0 ? recentDisplayCompanies : companies.slice(0, 5),
            )}
          </>
        ) : null}
        {query || showAllCompanies ? (
          <>
            {showAllCompanies && !query ? (
              <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                All organisations
              </DropdownMenuLabel>
            ) : null}
            {listedCompanies.length > 0 ? (
              renderCompanyRows(listedCompanies)
            ) : (
              <div className="px-3 py-4 text-sm text-muted-foreground" role="status">
                No organisations match “{search}”.
              </div>
            )}
          </>
        ) : null}
        {companies.length > 0 && !query && !showAllCompanies ? (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              setShowAllCompanies(true);
            }}
          >
            <Building2 className="size-4" />
            View all organisations
          </DropdownMenuItem>
        ) : null}
        {showAllCompanies && !query ? (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              setShowAllCompanies(false);
            }}
          >
            <Building2 className="size-4" />
            Back to recent organisations
          </DropdownMenuItem>
        ) : null}

        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/onboarding">
            <Plus className="size-4" />
            Add organisation
          </Link>
        </DropdownMenuItem>
        {!hasDemo ? (
          <DropdownMenuItem
            disabled={demoMutation.isPending}
            onSelect={(event) => {
              event.preventDefault();
              demoMutation.mutate();
            }}
          >
            {demoMutation.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Building2 className="size-4" />
            )}
            Open Demo Company
          </DropdownMenuItem>
        ) : null}

        {canViewSettings || canManageMembers || canViewBilling ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Organisation management
            </DropdownMenuLabel>
            {canViewSettings ? (
              <>
                <DropdownMenuItem asChild>
                  <Link to="/settings" search={{ section: "organisation" }}>
                    <Building2 className="size-4" />
                    Organisation profile & settings
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/settings" search={{ section: "dimensions" }}>
                    <MapPin className="size-4" />
                    Branches & locations
                  </Link>
                </DropdownMenuItem>
              </>
            ) : null}
            {canManageMembers ? (
              <DropdownMenuItem asChild>
                <Link to="/settings" search={{ section: "users" }}>
                  <UsersRound className="size-4" />
                  Users & permissions
                </Link>
              </DropdownMenuItem>
            ) : null}
            {canViewBilling ? (
              <DropdownMenuItem asChild>
                <Link to="/settings" search={{ section: "subscription" }}>
                  <CreditCard className="size-4" />
                  Subscription & billing
                </Link>
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}

        {company?.firm_access || can("accounting.view") ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Practice tools
            </DropdownMenuLabel>
            {can("accounting.view") ? (
              <>
                <DropdownMenuItem asChild>
                  <Link to="/accountant">
                    <Landmark className="size-4" />
                    Accountant workspace
                    <ArrowUpRight className="ml-auto size-3.5" />
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/accountant" search={{ tab: "workpapers" }}>
                    <FileSpreadsheet className="size-4" />
                    Workpapers
                    <ArrowUpRight className="ml-auto size-3.5" />
                  </Link>
                </DropdownMenuItem>
              </>
            ) : null}
            {can("reports.view") ? (
              <DropdownMenuItem asChild>
                <Link to="/reports">
                  <LifeBuoy className="size-4" />
                  Practice reporting
                  <ArrowUpRight className="ml-auto size-3.5" />
                </Link>
              </DropdownMenuItem>
            ) : null}
            {company?.firm_access ? (
              <>
                <DropdownMenuItem asChild>
                  <Link to="/firm" search={{ tab: "clients" }}>
                    <Building2 className="size-4" />
                    Firm management & clients
                    <ArrowUpRight className="ml-auto size-3.5" />
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/firm" search={{ tab: "work" }}>
                    <FileSpreadsheet className="size-4" />
                    Firm work & deadlines
                    <ArrowUpRight className="ml-auto size-3.5" />
                  </Link>
                </DropdownMenuItem>
              </>
            ) : null}
          </>
        ) : null}

        {can("appstore.view") || canViewSettings ? (
          <>
            <DropdownMenuSeparator />
            {can("appstore.view") ? (
              <>
                <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  StreakBooks applications
                </DropdownMenuLabel>
                <DropdownMenuItem asChild>
                  <Link to="/app-store">
                    <Grid2X2 className="size-4" />
                    All applications
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/app-store">
                    <PlugZap className="size-4" />
                    Integrations & marketplace
                  </Link>
                </DropdownMenuItem>
              </>
            ) : null}
            {canViewSettings ? (
              <DropdownMenuItem asChild>
                <Link to="/settings" search={{ section: "overview" }}>
                  <Settings className="size-4" />
                  All settings
                </Link>
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
