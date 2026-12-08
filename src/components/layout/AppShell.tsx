import { SettingsSurface } from "@/components/settings/SettingsSurface";
import { parseSettingsPanel, panelLabel } from "@/lib/settings/panels";
import { WorkspaceSettingsShortcut } from "@/components/settings/ModuleSettingsLinks";
import { SettingsDestinationLink } from "@/components/settings/ModuleSettingsLinks";
import { workspaceSettingsFor } from "@/lib/settings/module-navigation";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { LoadingState } from "@/components/common/states";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Ellipsis,
  History,
  LifeBuoy,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Star,
  UserRound,
} from "lucide-react";
import {
  GLOBAL_NAV_MENUS,
  groupWorkflowEntries,
  groupWorkspaceItems,
  activeWorkflowEntry,
  navItems,
  visibleLauncherNavigation,
  visiblePrimaryNavigation,
  type NavItem,
} from "@/lib/nav";
import { activeNavItem, activeNavLabel } from "@/lib/nav-active";
import { visiblePrimaryMenuCount } from "@/lib/navigation/primary-menu-overflow";
import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { cn } from "@/lib/utils";
import { friendlyAuthError, initialsFrom } from "@/lib/auth-helpers";
import { supabase } from "@/integrations/supabase/client";
import { useActiveCompany } from "@/hooks/use-active-company";
import { getOrganisationConfig } from "@/lib/settings/settings-centre.functions";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcuts";
import { useNavigationShortcuts } from "@/hooks/use-navigation-shortcuts";
import { usePdfViewerShortcuts } from "@/hooks/use-pdf-viewer-shortcuts";
import { useCan } from "@/hooks/use-can";
import { CompanySwitcher } from "@/components/layout/CompanySwitcher";
import { TransactionWorkspaceNavigation } from "@/components/layout/TransactionWorkspaceNavigation";
import { useTransactionViewport } from "@/components/layout/use-transaction-viewport";
import { CalculatorPopover } from "@/components/layout/CalculatorPopover";
import { GlobalSearch } from "@/components/layout/GlobalSearch";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { MessagesBell } from "@/components/messaging/MessagesBell";
import { CreateNewMenu } from "@/components/create-new/CreateNewMenu";
import { AppLauncher } from "@/components/app-store/AppLauncher";
import { VoiceAssistant } from "@/components/ai-voice/VoiceAssistant";
import { VoiceProvider } from "@/components/ai-voice/VoiceProvider";
import { BillingAccessBanner } from "@/components/billing/BillingAccessBanner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { PlatformAnnouncements } from "@/components/platform/PlatformAnnouncements";
import { StreakBooksBrand } from "@/components/brand/StreakBooksBrand";
import { recordFirmClientModuleAccess } from "@/lib/firm/firm.functions";
import { firmAccessModuleKey } from "@/lib/firm/firm-module-access";
import {
  resolveWorkspaceMode,
  resolveWorkspaceProfile,
  workspaceSidebarVisibilityClass,
} from "@/lib/workspace-mode";
import { useWorkspaceDirtyGuard } from "@/components/workspace/use-workspace-dirty-guard";
import { toast } from "sonner";
import {
  DEFAULT_PERSONAL_APPEARANCE,
  type NavigationLayout,
} from "@/lib/settings/personal-appearance";
import {
  getPersonalAppearancePreferences,
  savePersonalAppearancePreferences,
} from "@/lib/settings/personal-appearance.functions";

const COLLAPSE_KEY = "streakbooks-sidebar-collapsed";
const InPlaceSettingsPanel = lazy(() =>
  import("@/components/settings/InPlaceSettingsPanel").then((module) => ({
    default: module.InPlaceSettingsPanel,
  })),
);

function UserMenu({ user }: { user: User }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fullName = (user.user_metadata?.["full_name"] as string | undefined) ?? "";

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary outline-none transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
        >
          {initialsFrom(fullName, user.email)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-medium">{fullName || "Your account"}</div>
          <div className="truncate text-xs text-muted-foreground">{user.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/profile">
            <UserRound className="size-4" />
            Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/platform" search={{ section: "overview" }}>
            <UserRound className="size-4" />
            Platform control centre
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={handleSignOut}>
          <LogOut className="size-4" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Follow the active company's procurement configuration and fail closed while it loads. */
function usePurchaseRequisitionsEnabled(canViewPurchases: boolean) {
  const { company } = useActiveCompany();
  const getConfig = useServerFn(getOrganisationConfig);
  const config = useQuery({
    queryKey: ["organisation-config", company?.id, "purchases"],
    queryFn: () => getConfig({ data: { companyId: company!.id, category: "purchases" } }),
    enabled: Boolean(company?.id) && canViewPurchases,
  });
  return (
    canViewPurchases && config.isSuccess && config.data.document["requisitions_enabled"] === true
  );
}

function GroupedTopNavigation() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { can } = useCan();
  const requisitionsEnabled = usePurchaseRequisitionsEnabled(can("purchases.view"));
  const primaryMenus = visiblePrimaryNavigation(can, { requisitionsEnabled });
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreMeasureRef = useRef<HTMLButtonElement>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const [compactViewport, setCompactViewport] = useState(false);
  const [expandedOverflowId, setExpandedOverflowId] = useState<string | null>(null);
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  useEffect(() => setPinnedPaths(readWorkspacePaths(NAV_PINS_KEY, NAV_MAX_PINS)), []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 799px)");
    const sync = () => setCompactViewport(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const togglePinnedPath = (path: string) => {
    const updated = pinnedPaths.includes(path)
      ? pinnedPaths.filter((item) => item !== path)
      : [path, ...pinnedPaths].slice(0, NAV_MAX_PINS);
    setPinnedPaths(updated);
    try {
      window.localStorage.setItem(NAV_PINS_KEY, JSON.stringify(updated));
      window.dispatchEvent(new Event("streakbooks-navigation-pins-change"));
    } catch {
      /* Browser storage may be unavailable. */
    }
  };
  const isActive = (to: string) =>
    to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(to + "/");
  const menuSignature = primaryMenus.map((item) => item.id).join("|");
  const overflowEntries = (item: (typeof GLOBAL_NAV_MENUS)[number]) => {
    const module = navItems.find((candidate) => candidate.to === item.entries[0]?.to);
    const settings = workspaceSettingsFor(item.entries[0]?.to ?? "");
    const canOpenSettings =
      settings &&
      !item.entries.some((entry) => entry.to === settings.destination.to) &&
      (!settings.destination.permission || can(settings.destination.permission));

    return (
      <>
        {groupWorkflowEntries(item.id, item.entries).map((group, index) => (
          <div key={group.label ?? "overview"}>
            {index > 0 && <DropdownMenuSeparator />}
            {group.label && (
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {group.label}
              </DropdownMenuLabel>
            )}
            {group.entries.map((entry) => (
              <DropdownMenuItem key={entry.to} asChild>
                <Link
                  to={entry.to}
                  aria-current={
                    activeWorkflowEntry(pathname, item.entries) === entry.to ? "page" : undefined
                  }
                  className="gap-2"
                  onClick={() => setExpandedOverflowId(null)}
                >
                  <item.icon className="size-4" aria-hidden />
                  <span>{entry.label}</span>
                </Link>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
        {module ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                togglePinnedPath(module.to);
              }}
            >
              <Star
                className={cn(
                  "size-4",
                  pinnedPaths.includes(module.to) && "fill-current text-primary",
                )}
                aria-hidden
              />
              {pinnedPaths.includes(module.to) ? "Remove from favourites" : "Add to favourites"}
            </DropdownMenuItem>
          </>
        ) : null}
        {canOpenSettings ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <SettingsDestinationLink destination={settings.destination} className="gap-2">
                <Settings className="size-4" aria-hidden />
                <span>{settings.label}</span>
              </SettingsDestinationLink>
            </DropdownMenuItem>
          </>
        ) : null}
      </>
    );
  };
  const overflowMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={compactViewport ? "Open module navigation" : "More navigation menus"}
          title={compactViewport ? "Open module navigation" : "More navigation menus"}
          className="h-9 shrink-0 gap-1 px-2 text-[13px]"
        >
          {compactViewport ? (
            <Menu className="size-4" aria-hidden />
          ) : (
            <Ellipsis className="size-4" aria-hidden />
          )}
          <span className="max-[799px]:hidden">More</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={6}
        collisionPadding={12}
        className="max-h-[min(75vh,36rem)] w-64 overflow-y-auto"
        onCloseAutoFocus={() => setExpandedOverflowId(null)}
      >
        <DropdownMenuLabel>{compactViewport ? "Navigation" : "More modules"}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {compactViewport ? (
          expandedOverflowId ? (
            <>
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  setExpandedOverflowId(null);
                }}
              >
                <ChevronRight className="size-4 rotate-180" aria-hidden />
                Back to modules
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {(() => {
                const item = primaryMenus.find((candidate) => candidate.id === expandedOverflowId);
                return item ? (
                  <>
                    <DropdownMenuLabel className="flex items-center gap-2 text-xs text-muted-foreground">
                      {item.label}
                    </DropdownMenuLabel>
                    {overflowEntries(item)}
                  </>
                ) : null;
              })()}
            </>
          ) : (
            primaryMenus.slice(visibleCount).map((item) => (
              <DropdownMenuItem
                key={item.id}
                onSelect={(event) => {
                  event.preventDefault();
                  setExpandedOverflowId(item.id);
                }}
                className="min-h-10"
              >
                {item.label}
                <ChevronRight className="ml-auto size-4" aria-hidden />
              </DropdownMenuItem>
            ))
          )
        ) : (
          primaryMenus.slice(visibleCount).map((item) => (
            <DropdownMenuSub key={item.id}>
              <DropdownMenuSubTrigger className="min-h-10 gap-2">
                <item.icon className="size-4" aria-hidden />
                <span>{item.label}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                sideOffset={6}
                align="start"
                collisionPadding={12}
                className="max-h-[min(75vh,36rem)] w-72 overflow-y-auto"
              >
                <DropdownMenuLabel className="flex items-center gap-2 text-xs text-muted-foreground">
                  {item.label}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {overflowEntries(item)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const menu = (item: (typeof GLOBAL_NAV_MENUS)[number]) => {
    const { id, label, entries } = item;
    const active = entries.some((entry) => isActive(entry.to));
    const settings = workspaceSettingsFor(entries[0]?.to ?? "");
    return (
      <DropdownMenu key={id}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-primary-menu={id}
            aria-current={active ? "page" : undefined}
            className={cn(
              "h-9 shrink-0 gap-1 px-2 text-[13px]",
              active && "bg-accent/70 text-accent-foreground",
            )}
          >
            {label}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-[min(70vh,34rem)] min-w-56 overflow-y-auto"
        >
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {groupWorkflowEntries(id, entries).map((group, index) => (
            <div key={group.label ?? "overview"}>
              {index > 0 && <DropdownMenuSeparator />}
              {group.label && (
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {group.label}
                </DropdownMenuLabel>
              )}
              {group.entries.map((entry) => {
                const selected = activeWorkflowEntry(pathname, entries) === entry.to;
                return (
                  <DropdownMenuItem key={entry.to} asChild>
                    <Link
                      to={entry.to}
                      aria-current={selected ? "page" : undefined}
                      className="gap-2"
                    >
                      <span>{entry.label}</span>
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </div>
          ))}
          {(() => {
            const module = navItems.find((item) => item.to === entries[0]?.to);
            return module ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => togglePinnedPath(module.to)}>
                  <Star
                    className={cn(
                      "size-4",
                      pinnedPaths.includes(module.to) && "fill-current text-primary",
                    )}
                    aria-hidden
                  />
                  {pinnedPaths.includes(module.to) ? "Remove from favourites" : "Add to favourites"}
                </DropdownMenuItem>
              </>
            ) : null;
          })()}
          {settings &&
          !entries.some((entry) => entry.to === settings.destination.to) &&
          (!settings.destination.permission || can(settings.destination.permission)) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <SettingsDestinationLink destination={settings.destination} className="gap-2">
                  <Settings className="size-4" aria-hidden />
                  <span>{settings.label}</span>
                </SettingsDestinationLink>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  useEffect(() => {
    const nav = navRef.current;
    const measurements = measureRef.current;
    const moreMeasurement = moreMeasureRef.current;
    if (!nav || !measurements || !moreMeasurement) return;
    let mounted = true;
    const updateVisibleMenus = () => {
      if (!mounted) return;
      const widths = Array.from(
        measurements.querySelectorAll<HTMLElement>("[data-nav-measure-item]"),
        (item) => item.getBoundingClientRect().width,
      );
      const gap = Number.parseFloat(window.getComputedStyle(nav).columnGap) || 0;
      const availableWidth = nav.getBoundingClientRect().width;
      const overflowWidth = moreMeasurement.getBoundingClientRect().width;
      setVisibleCount(visiblePrimaryMenuCount(widths, availableWidth, overflowWidth, gap));
    };
    const observer = new ResizeObserver(updateVisibleMenus);
    observer.observe(nav);
    observer.observe(measurements);
    observer.observe(moreMeasurement);
    measurements
      .querySelectorAll<HTMLElement>("[data-nav-measure-item]")
      .forEach((item) => observer.observe(item));
    const header = nav.closest("header");
    header
      ?.querySelectorAll<HTMLElement>(
        "[data-header-company-switcher], [data-header-utility-toolbar]",
      )
      .forEach((item) => observer.observe(item));
    window.addEventListener("resize", updateVisibleMenus);
    updateVisibleMenus();
    void document.fonts?.ready.then(() => {
      if (mounted) updateVisibleMenus();
    });
    return () => {
      mounted = false;
      observer.disconnect();
      window.removeEventListener("resize", updateVisibleMenus);
    };
  }, [compactViewport, menuSignature]);

  return (
    <nav
      ref={navRef}
      aria-label="Main navigation"
      className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-visible"
    >
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 flex w-0 overflow-hidden items-center gap-0.5 whitespace-nowrap"
      >
        {primaryMenus.map((item) => (
          <Button
            key={item.id}
            variant="ghost"
            size="sm"
            tabIndex={-1}
            data-nav-measure-item
            className="h-9 shrink-0 gap-1 px-2 text-[13px]"
          >
            {item.label}
          </Button>
        ))}
        <Button
          ref={moreMeasureRef}
          variant="ghost"
          size="sm"
          tabIndex={-1}
          className="h-9 shrink-0 gap-1 px-2 text-[13px]"
        >
          {compactViewport ? (
            <Menu className="size-4" aria-hidden />
          ) : (
            <Ellipsis className="size-4" aria-hidden />
          )}
          <span className="max-[799px]:hidden">More</span>
        </Button>
      </div>
      {primaryMenus.slice(0, visibleCount).map(menu)}
      {visibleCount < primaryMenus.length ? overflowMenu : null}
    </nav>
  );
}

function NavigationLayoutSwitcher({
  value,
  onChange,
  disabled = false,
  showLabel = false,
}: {
  value: NavigationLayout;
  onChange: (value: NavigationLayout) => void;
  disabled?: boolean;
  showLabel?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={showLabel ? "sm" : "icon"}
          aria-label="Change navigation layout"
          title="Navigation layout"
          className={
            showLabel
              ? "w-full justify-start gap-2 px-2 pointer-coarse:h-11 pointer-coarse:min-h-11"
              : undefined
          }
          disabled={disabled}
        >
          <ChevronsUpDown className="size-4" aria-hidden />
          {showLabel ? <span>Navigation layout</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Navigation layout</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onChange("top")}
          aria-checked={value === "top"}
          role="menuitemradio"
        >
          Top navigation {value === "top" ? "· Selected" : ""}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => onChange("sidebar")}
          aria-checked={value === "sidebar"}
          role="menuitemradio"
        >
          Sidebar navigation {value === "sidebar" ? "· Selected" : ""}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HeaderTools({
  userId,
  transactionMode,
  overflowItems,
  navigationLayout,
  onNavigationLayoutChange,
  navigationLayoutDisabled,
}: {
  userId: string;
  transactionMode: boolean;
  overflowItems: ReactNode[];
  navigationLayout: NavigationLayout;
  onNavigationLayoutChange: (value: NavigationLayout) => void;
  navigationLayoutDisabled: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="More tools"
          title="More tools"
          className="shrink-0"
        >
          <Ellipsis className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 p-2">
        {overflowItems.length > 0 ? (
          <>
            <DropdownMenuLabel>Workspace tools</DropdownMenuLabel>
            <div
              role="group"
              aria-label="Workspace tools"
              className="flex flex-col items-stretch gap-1"
            >
              {overflowItems}
            </div>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <div className="hidden max-[640px]:block">
          <DropdownMenuSeparator />
          <div
            role="group"
            aria-label="Organisation and quick actions"
            className="flex flex-col items-stretch gap-1"
          >
            <div className="hidden max-[480px]:block">
              <CompanySwitcher compact userId={userId} transactionMode={transactionMode} />
            </div>
          </div>
        </div>
        <DropdownMenuSeparator />
        <NavigationLayoutSwitcher
          value={navigationLayout}
          onChange={onNavigationLayoutChange}
          disabled={navigationLayoutDisabled}
          showLabel
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PriorityUtilityActions({
  companyId,
  user,
  currentPath,
  transactionMode,
  navigationLayout,
  onNavigationLayoutChange,
  navigationLayoutDisabled,
}: {
  companyId: string | null;
  user: User;
  currentPath: string;
  transactionMode: boolean;
  navigationLayout: NavigationLayout;
  onNavigationLayoutChange: (value: NavigationLayout) => void;
  navigationLayoutDisabled: boolean;
}) {
  const { can } = useCan();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const fixedRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const actions = [
    {
      id: "create",
      inline: <CreateNewMenu userId={user.id} />,
      menu: <CreateNewMenu userId={user.id} />,
    },
    { id: "voice", inline: <VoiceAssistant />, menu: <VoiceAssistant /> },
    { id: "calculator", inline: <CalculatorPopover />, menu: <CalculatorPopover showLabel /> },
    { id: "launcher", inline: <AppLauncher />, menu: <AppLauncher showLabel /> },
    {
      id: "messages",
      inline: <MessagesBell companyId={companyId} />,
      menu: <MessagesBell companyId={companyId} showLabel />,
    },
    { id: "favourites", inline: <FavouritesTopMenu />, menu: <FavouritesTopMenu showLabel /> },
    {
      id: "recent",
      inline: <RecentTopMenu currentPath={currentPath} />,
      menu: <RecentTopMenu currentPath={currentPath} showLabel />,
    },
    {
      id: "notifications",
      inline: <NotificationBell companyId={companyId} userId={user.id} />,
      menu: <NotificationBell companyId={companyId} userId={user.id} showLabel />,
    },
    ...(can("company.settings.edit")
      ? [
          {
            id: "settings",
            inline: (
              <Button asChild variant="ghost" size="icon" className="shrink-0">
                <Link
                  to="/settings"
                  search={{ section: "overview" }}
                  aria-label="Settings"
                  title="Settings"
                >
                  <Settings className="size-4" aria-hidden />
                </Link>
              </Button>
            ),
            menu: (
              <Button asChild variant="ghost" size="sm" className="w-full justify-start gap-2 px-2">
                <Link to="/settings" search={{ section: "overview" }}>
                  <Settings className="size-4" aria-hidden />
                  Settings
                </Link>
              </Button>
            ),
          },
        ]
      : []),
    {
      id: "help",
      inline: (
        <Button asChild variant="ghost" size="icon" className="shrink-0">
          <Link to="/help" search={{ q: "" }} aria-label="Help & support" title="Help & support">
            <LifeBuoy className="size-4" aria-hidden />
          </Link>
        </Button>
      ),
      menu: (
        <Button asChild variant="ghost" size="sm" className="w-full justify-start gap-2 px-2">
          <Link to="/help" search={{ q: "" }}>
            <LifeBuoy className="size-4" aria-hidden />
            Help &amp; support
          </Link>
        </Button>
      ),
    },
  ];
  const signature = actions.map((action) => action.id).join("|");

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const fixed = fixedRef.current;
    const measure = measureRef.current;
    if (!toolbar || !fixed || !measure) return;
    const recalculate = () => {
      const available = toolbar.getBoundingClientRect().width - fixed.getBoundingClientRect().width;
      const gap = Number.parseFloat(getComputedStyle(toolbar).columnGap) || 0;
      const widths = Array.from(measure.children).map((item) => item.getBoundingClientRect().width);
      let used = gap;
      let count = 0;
      for (const width of widths) {
        const next = used + width + (count > 0 ? gap : 0);
        if (next > available + 0.5) break;
        used = next;
        count += 1;
      }
      setVisibleCount((current) => (current === count ? current : count));
    };
    recalculate();
    const observer = new ResizeObserver(recalculate);
    observer.observe(toolbar);
    observer.observe(fixed);
    Array.from(measure.children).forEach((item) => observer.observe(item));
    const company = document.querySelector<HTMLElement>("[data-header-company-switcher]");
    if (company) observer.observe(company);
    window.addEventListener("resize", recalculate);
    void document.fonts?.ready.then(recalculate);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", recalculate);
    };
  }, [signature]);

  const overflowItems = actions
    .slice(visibleCount)
    .map((action) => <div key={action.id}>{action.menu}</div>);
  return (
    <div
      ref={toolbarRef}
      data-header-utility-toolbar
      className="relative flex flex-1 flex-nowrap items-center gap-1"
    >
      <div
        role="group"
        aria-label="Workspace tools"
        className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden"
      >
        {actions.slice(0, visibleCount).map((action) => (
          <div key={action.id} className="shrink-0">
            {action.inline}
          </div>
        ))}
      </div>
      <div ref={fixedRef} className="flex shrink-0 flex-nowrap items-center gap-1">
        <GlobalSearch userId={user.id} />
        <ThemeToggle />
        <HeaderTools
          userId={user.id}
          transactionMode={transactionMode}
          overflowItems={overflowItems}
          navigationLayout={navigationLayout}
          onNavigationLayoutChange={onNavigationLayoutChange}
          navigationLayoutDisabled={navigationLayoutDisabled}
        />
        <UserMenu user={user} />
      </div>
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 -z-10 flex w-0 flex-nowrap gap-1 overflow-hidden"
      >
        {actions.map((action) => (
          <Button
            key={action.id}
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 pointer-coarse:size-11"
          >
            <span className="size-4" />
          </Button>
        ))}
      </div>
      <span className="sr-only">
        {overflowItems.length} additional workspace tools in More tools
      </span>
    </div>
  );
}

function HeaderUtilityToolbar({
  companyId,
  user,
  currentPath,
  transactionMode,
  navigationLayout,
  onNavigationLayoutChange,
  navigationLayoutDisabled,
}: {
  companyId: string | null;
  user: User;
  currentPath: string;
  transactionMode: boolean;
  navigationLayout: NavigationLayout;
  onNavigationLayoutChange: (value: NavigationLayout) => void;
  navigationLayoutDisabled: boolean;
}) {
  return (
    <PriorityUtilityActions
      companyId={companyId}
      user={user}
      currentPath={currentPath}
      transactionMode={transactionMode}
      navigationLayout={navigationLayout}
      onNavigationLayoutChange={onNavigationLayoutChange}
      navigationLayoutDisabled={navigationLayoutDisabled}
    />
  );
}

/** A distinct StreakBooks workspace navigator: searchable, pin-able and route-aware.
 * All destinations remain native hyperlinks, including new-tab/middle-click support.
 */
function NavLink({
  item,
  collapsed,
  active,
  pinned,
  onNavigate,
  onTogglePin,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
  pinned: boolean;
  onNavigate?: (() => void) | undefined;
  onTogglePin?: ((path: string) => void) | undefined;
}) {
  const link = (
    <Link
      to={item.to}
      {...(item.to === "/settings" ? { search: { section: "overview" } } : {})}
      onClick={(event: import("react").MouseEvent<HTMLElement>) => {
        // Modified clicks preserve the workspace and open another tab as normal.
        if (
          event.button === 0 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          onNavigate?.();
        }
      }}
      activeOptions={{ exact: item.to === "/" }}
      aria-label={collapsed ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      data-active={active ? "true" : undefined}
      data-nav-group={item.group}
      {...(item.to === "/ai-assistant" ? { "data-nav-accent": "ai" } : {})}
      className={cn(
        "lb-nav-link group relative flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-lg border border-transparent px-3 py-2 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar motion-reduce:transition-none pointer-coarse:min-h-11",
        collapsed && "justify-center px-0",
      )}
    >
      <item.icon className="size-4 shrink-0" aria-hidden />
      {collapsed ? null : <span className="truncate">{item.label}</span>}
    </Link>
  );
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <div className="group/nav flex items-center gap-1 rounded-lg">
      {link}
      {onTogglePin ? (
        <button
          type="button"
          onClick={() => onTogglePin(item.to)}
          aria-label={(pinned ? "Unpin " : "Pin ") + item.label}
          aria-pressed={pinned}
          title={pinned ? "Remove from favourites" : "Add to favourites"}
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-md text-sidebar-foreground/65 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:size-11",
            pinned
              ? "text-sidebar-primary"
              : "opacity-70 lg:opacity-0 lg:group-hover/nav:opacity-100 lg:focus:opacity-100",
          )}
        >
          <Star className={cn("size-3.5", pinned && "fill-current")} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

const NAV_PINS_KEY = "streakbooks.workspace.pins.v1";
const NAV_MAX_PINS = 8;
const NAV_RECENTS_KEY = "streakbooks.workspace.recent.v1";
const NAV_MAX_RECENTS = 5;

function readWorkspacePaths(key: string, max: number): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const paths = new Set(navItems.map((item) => item.to));
    return parsed
      .filter((path): path is string => typeof path === "string" && paths.has(path))
      .filter((path, index, items) => items.indexOf(path) === index)
      .slice(0, max);
  } catch {
    return [];
  }
}

function FavouritesTopMenu({ showLabel = false }: { showLabel?: boolean }) {
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    const syncPins = () => setPaths(readWorkspacePaths(NAV_PINS_KEY, NAV_MAX_PINS));
    syncPins();
    window.addEventListener("streakbooks-navigation-pins-change", syncPins);
    return () => window.removeEventListener("streakbooks-navigation-pins-change", syncPins);
  }, []);
  const items = paths
    .map((path) => navItems.find((item) => item.to === path))
    .filter((item): item is NavItem => Boolean(item));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={showLabel ? "sm" : "icon"}
          aria-label="Favourites"
          title="Favourites"
          className={showLabel ? "w-full justify-start gap-2 px-2" : "shrink-0"}
        >
          <Star className="size-4" aria-hidden />
          {showLabel ? <span>Favourites</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(70vh,34rem)] min-w-56 overflow-y-auto"
      >
        <DropdownMenuLabel>Favourites</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <div className="px-2 py-3 text-sm text-muted-foreground">
            Pin a workspace from the sidebar to keep it here.
          </div>
        ) : (
          items.map((item) => (
            <DropdownMenuItem key={item.to} asChild>
              <Link
                to={item.to}
                {...(item.to === "/settings" ? { search: { section: "overview" } } : {})}
                className="gap-2"
              >
                <Star className="size-4 fill-current text-primary" aria-hidden />
                <span>{item.label}</span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RecentTopMenu({
  currentPath,
  showLabel = false,
}: {
  currentPath: string;
  showLabel?: boolean;
}) {
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    const active = activeNavItem(currentPath)?.to;
    const updated = readWorkspacePaths(NAV_RECENTS_KEY, NAV_MAX_RECENTS).filter(
      (path) => path !== active,
    );
    if (active) updated.unshift(active);
    const limited = updated.slice(0, NAV_MAX_RECENTS);
    try {
      window.localStorage.setItem(NAV_RECENTS_KEY, JSON.stringify(limited));
    } catch {
      /* Recent workspace history is an optional browser convenience. */
    }
    setPaths(limited);
  }, [currentPath]);
  const items = paths
    .map((path) => navItems.find((item) => item.to === path))
    .filter((item): item is NavItem => Boolean(item));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={showLabel ? "sm" : "icon"}
          aria-label="Recent activity"
          title="Recent activity"
          className={showLabel ? "w-full justify-start gap-2 px-2" : "shrink-0"}
        >
          <History className="size-4" aria-hidden />
          {showLabel ? <span>Recent</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(70vh,34rem)] min-w-56 overflow-y-auto"
      >
        <DropdownMenuLabel>Recently accessed</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <div className="px-2 py-3 text-sm text-muted-foreground">No recent workspaces yet.</div>
        ) : (
          items.map((item) => (
            <DropdownMenuItem key={item.to} asChild>
              <Link
                to={item.to}
                {...(item.to === "/settings" ? { search: { section: "overview" } } : {})}
                className="gap-2"
              >
                <item.icon className="size-4" aria-hidden />
                <span>{item.label}</span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavList({
  collapsed = false,
  onNavigate,
  onExpand,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  onExpand?: () => void;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { can } = useCan();
  const requisitionsEnabled = usePurchaseRequisitionsEnabled(can("purchases.view"));
  const primaryMenus = visiblePrimaryNavigation(can, { requisitionsEnabled });
  const brandingOrigin = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>)["from"],
  });
  const activeTo = activeNavItem(pathname, brandingOrigin)?.to ?? null;
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [pins, setPins] = useState<string[]>([]);
  const [expandedMenus, setExpandedMenus] = useState<string[] | null>(null);

  useEffect(() => {
    const syncPins = () => setPins(readWorkspacePaths(NAV_PINS_KEY, NAV_MAX_PINS));
    syncPins();
    window.addEventListener("streakbooks-navigation-pins-change", syncPins);
    return () => window.removeEventListener("streakbooks-navigation-pins-change", syncPins);
  }, []);

  function togglePin(path: string) {
    setPins((previous) => {
      const updated = previous.includes(path)
        ? previous.filter((p) => p !== path)
        : [path, ...previous].slice(0, NAV_MAX_PINS);
      try {
        window.localStorage.setItem(NAV_PINS_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event("streakbooks-navigation-pins-change"));
      } catch {
        /* browser storage unavailable */
      }
      return updated;
    });
  }

  const search = query.trim().toLocaleLowerCase();
  const matches = (item: NavItem) =>
    !search || (item.label + " " + item.description).toLocaleLowerCase().includes(search);
  const matchesEntry = (label: string) => !search || label.toLocaleLowerCase().includes(search);
  const visibleWorkspaces = visibleLauncherNavigation(can);
  const otherWorkspaceMatches = visibleWorkspaces.filter(matches);
  const routeActive = (path: string) =>
    path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(path + "/");
  const activeMenuIds = primaryMenus
    .filter((menu) => menu.entries.some((entry) => routeActive(entry.to)))
    .map((menu) => menu.id);
  const byPath = (path: string) =>
    navItems.find((item) => item.to === path && (!item.permission || can(item.permission)));
  const shortcutItems = (paths: string[]) =>
    paths.map(byPath).filter((item): item is NavItem => Boolean(item && matches(item)));
  const makeLink = (item: NavItem) => (
    <NavLink
      key={item.to}
      item={item}
      collapsed={collapsed}
      active={item.to === activeTo}
      pinned={pins.includes(item.to)}
      onNavigate={onNavigate}
      onTogglePin={togglePin}
    />
  );
  const renderMenu = (menu: (typeof GLOBAL_NAV_MENUS)[number], index: number) => {
    const entries = menu.entries.filter((entry) => matchesEntry(entry.label));
    if (entries.length === 0) return null;
    const headingId = "nav-menu-" + menu.id;
    const active = menu.entries.some((entry) => routeActive(entry.to));
    const settings = workspaceSettingsFor(menu.entries[0]?.to ?? "");
    const expanded =
      !collapsed &&
      (search
        ? entries.length > 0
        : expandedMenus === null
          ? active
          : expandedMenus.includes(menu.id));
    return (
      <div
        key={menu.id}
        role="group"
        aria-labelledby={headingId}
        className={cn(index > 0 && "mt-1")}
      >
        <button
          id={headingId}
          type="button"
          aria-expanded={expanded}
          aria-controls={headingId + "-items"}
          onClick={() => {
            if (collapsed) {
              onExpand?.();
              setExpandedMenus([...activeMenuIds, menu.id]);
              return;
            }
            setExpandedMenus((previous) => {
              const current = previous ?? activeMenuIds;
              return current.includes(menu.id)
                ? current.filter((id) => id !== menu.id)
                : [...current, menu.id];
            });
          }}
          className={cn(
            "flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:min-h-11",
            active && "bg-sidebar-accent/80 text-sidebar-accent-foreground",
            collapsed && "justify-center px-0",
          )}
          title={collapsed ? menu.label : undefined}
        >
          <menu.icon className="size-4 shrink-0" aria-hidden />
          {collapsed ? null : <span className="min-w-0 flex-1 truncate">{menu.label}</span>}
          {collapsed ? null : expanded ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          )}
        </button>
        <div
          id={headingId + "-items"}
          className={cn("space-y-0.5 pl-5 pt-0.5", !expanded && "hidden")}
        >
          {groupWorkflowEntries(menu.id, entries).map((group, groupIndex) => (
            <div
              key={group.label ?? "overview"}
              className={cn(groupIndex > 0 && "mt-1 border-t border-sidebar-border pt-1")}
            >
              {group.label && (
                <div className="px-2 py-1 text-xs font-medium text-sidebar-foreground/65">
                  {group.label}
                </div>
              )}
              {group.entries.map((entry) => {
                const selected = activeWorkflowEntry(pathname, menu.entries) === entry.to;
                const module = navItems.find((item) => item.to === entry.to);
                return (
                  <div key={entry.to} className="group/nav flex items-center gap-1 rounded-md">
                    <Link
                      to={entry.to}
                      onClick={(event) => {
                        if (
                          event.button === 0 &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          !event.shiftKey &&
                          !event.altKey
                        )
                          onNavigate?.();
                      }}
                      aria-current={selected ? "page" : undefined}
                      data-active={selected ? "true" : undefined}
                      className={cn(
                        "flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-[13px] text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:min-h-11",
                        selected && "bg-sidebar-accent text-sidebar-accent-foreground font-medium",
                      )}
                    >
                      <menu.icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                      <span className="truncate">{entry.label}</span>
                    </Link>
                    {module ? (
                      <button
                        type="button"
                        onClick={() => togglePin(module.to)}
                        aria-label={(pins.includes(module.to) ? "Unpin " : "Pin ") + module.label}
                        aria-pressed={pins.includes(module.to)}
                        title={
                          pins.includes(module.to) ? "Remove from favourites" : "Add to favourites"
                        }
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-md text-sidebar-foreground/65 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:size-11",
                          pins.includes(module.to)
                            ? "text-sidebar-primary"
                            : "opacity-70 lg:opacity-0 lg:group-hover/nav:opacity-100 lg:focus:opacity-100",
                        )}
                      >
                        <Star
                          className={cn("size-3.5", pins.includes(module.to) && "fill-current")}
                          aria-hidden
                        />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
          {settings &&
          !menu.entries.some((entry) => entry.to === settings.destination.to) &&
          !search &&
          (!settings.destination.permission || can(settings.destination.permission)) ? (
            <div className="mt-1 border-t border-sidebar-border pt-1">
              <SettingsDestinationLink
                destination={settings.destination}
                ariaLabel={settings.label}
                className="flex min-h-9 items-center gap-2 rounded-md px-2 text-[13px] text-sidebar-foreground/80 outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:min-h-11"
              >
                <Settings className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{settings.label}</span>
                <Settings className="size-3.5 shrink-0 opacity-65" aria-hidden />
              </SettingsDestinationLink>
            </div>
          ) : null}
        </div>
      </div>
    );
  };
  const pinnedItems = shortcutItems(pins);
  return (
    <TooltipProvider delayDuration={150}>
      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        {!collapsed ? (
          <div className="mb-3 px-1">
            <label htmlFor={searchId} className="sr-only">
              Filter navigation
            </label>
            <div className="lb-nav-search flex items-center gap-2 rounded-xl border border-sidebar-border/80 bg-sidebar-accent/40 px-3 transition-[border-color,box-shadow] focus-within:border-sidebar-ring/75 focus-within:ring-2 focus-within:ring-sidebar-ring/40">
              <Search className="size-4 shrink-0 text-sidebar-foreground/60" aria-hidden />
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a workspace..."
                className="h-10 min-w-0 flex-1 bg-transparent text-sm text-sidebar-foreground outline-none placeholder:text-sidebar-foreground/55"
              />
            </div>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!collapsed && pinnedItems.length > 0 ? (
            <div role="group" aria-label="Favourites" className="mb-3">
              <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/65">
                Favourites
              </div>
              <div className="space-y-0.5">{pinnedItems.map(makeLink)}</div>
            </div>
          ) : null}
          {primaryMenus.map(renderMenu)}
          {otherWorkspaceMatches.length > 0 ? (
            <div
              role="group"
              aria-label="Other workspaces"
              className="mt-3 border-t border-sidebar-border pt-2"
            >
              {!collapsed && (
                <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/65">
                  Other workspaces
                </div>
              )}
              {groupWorkspaceItems(otherWorkspaceMatches).map((group) => (
                <div key={group.id} role="group" aria-label={group.label ?? "Other workspaces"}>
                  {!collapsed && group.label && (
                    <div className="px-3 pt-2 pb-1 text-xs text-sidebar-foreground/65">
                      {group.label}
                    </div>
                  )}
                  {group.entries.map(makeLink)}
                </div>
              ))}
            </div>
          ) : null}
          {search &&
          !primaryMenus.some((menu) => menu.entries.some((entry) => matchesEntry(entry.label))) &&
          otherWorkspaceMatches.length === 0 ? (
            <p role="status" className="px-3 py-4 text-sm text-sidebar-foreground/70">
              No matching workspace
            </p>
          ) : null}
        </div>
      </nav>
    </TooltipProvider>
  );
}

function SidebarFooter({ isDemo, collapsed }: { isDemo: boolean; collapsed?: boolean }) {
  if (collapsed) return null;
  return (
    <div className="border-t border-sidebar-border px-5 py-3 text-[11px] text-sidebar-foreground/70">
      {isDemo ? "Demo company · same posting engine as live books" : "Double-entry ledger enabled"}
    </div>
  );
}

/** Breadcrumb trail for the current route; ancestors link only when they are real routes. */
function Breadcrumbs({ fullBleed = false }: { fullBleed?: boolean }) {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const brandingOrigin = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>)["from"],
  });
  const settingsPanel = useRouterState({
    select: (s) =>
      parseSettingsPanel((s.location.search as Record<string, unknown>)["settingsPanel"]),
  });
  const ownerSection = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>)["section"],
  });
  const baseCrumbs = buildBreadcrumbs(pathname, brandingOrigin);
  const crumbs = settingsPanel
    ? [
        ...baseCrumbs.map((c) => ({ ...c, current: false })),
        {
          label: panelLabel(
            settingsPanel,
            pathname.startsWith("/purchases")
              ? "purchases"
              : typeof ownerSection === "string"
                ? ownerSection
                : undefined,
          ),
          to: pathname + "?settingsPanel=" + settingsPanel,
          current: true,
        },
      ]
    : baseCrumbs;
  if (crumbs.length === 0) return null;
  const known = (path: string) =>
    Object.prototype.hasOwnProperty.call(router.routesByPath, path) ||
    Object.prototype.hasOwnProperty.call(router.routesByPath, `${path}/`);
  return (
    <nav
      aria-label="Breadcrumb"
      className={cn(
        "lb-page-context-header min-w-0 border-b border-border/50 px-4 py-2 md:px-7 lg:px-9",
        fullBleed &&
          "lg:-ml-[var(--lb-sidebar-current-width)] lg:w-[calc(100%+var(--lb-sidebar-current-width))]",
      )}
    >
      <ol className="flex items-center gap-1 text-sm text-muted-foreground">
        {crumbs.map((c, i) => (
          <li key={c.to} className="flex min-w-0 items-center gap-1">
            {i > 0 ? <ChevronRight className="size-3.5 shrink-0" aria-hidden /> : null}
            {!c.current && known(c.to) ? (
              <Link
                to={c.to}
                search={(previous: Record<string, unknown>) => {
                  const next = { ...previous };
                  delete next["settingsPanel"];
                  delete next["settingsTrail"];
                  return next;
                }}
                className="truncate rounded-sm hover:text-foreground"
              >
                {c.label}
              </Link>
            ) : (
              <span
                className={cn("truncate", c.current && "font-medium text-foreground")}
                {...(c.current ? { "aria-current": "page" as const } : {})}
              >
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function AppShell({ children, user }: { children: ReactNode; user: User }) {
  return (
    <VoiceProvider userId={user.id}>
      <AppShellLayout user={user}>{children}</AppShellLayout>
    </VoiceProvider>
  );
}

function AppShellLayout({ children, user }: { children: ReactNode; user: User }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const workspaceMode = useRouterState({
    select: (s) =>
      resolveWorkspaceMode(
        s.location.pathname,
        new URLSearchParams(s.location.search as Record<string, string>).toString(),
      ),
  });
  const workspaceProfile = useRouterState({
    select: (s) =>
      resolveWorkspaceProfile(
        s.location.pathname,
        new URLSearchParams(s.location.search as Record<string, string>).toString(),
      ),
  });
  const transactionMode = workspaceMode === "transaction";
  useTransactionViewport(pathname, transactionMode);
  const settingsPanel = useRouterState({
    select: (s) =>
      parseSettingsPanel((s.location.search as Record<string, unknown>)["settingsPanel"]),
  });
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [navigationLayout, setNavigationLayout] = useState<NavigationLayout>(
    DEFAULT_PERSONAL_APPEARANCE.navigationLayout,
  );
  const mainRef = useRef<HTMLElement>(null);
  const unsavedTransactionDialog = useWorkspaceDirtyGuard(mainRef, transactionMode);
  const previousPath = useRef(pathname);
  const { company, isPending } = useActiveCompany();
  const { can } = useCan();
  const queryClient = useQueryClient();
  const fetchAppearance = useServerFn(getPersonalAppearancePreferences);
  const saveAppearance = useServerFn(savePersonalAppearancePreferences);
  const appearanceKey = ["personal-appearance", user.id] as const;
  const appearanceQuery = useQuery({
    queryKey: appearanceKey,
    queryFn: () => fetchAppearance({ data: {} }),
  });
  const navigationLayoutMutation = useMutation({
    mutationFn: (value: NavigationLayout) =>
      saveAppearance({
        data: { ...(appearanceQuery.data ?? DEFAULT_PERSONAL_APPEARANCE), navigationLayout: value },
      }),
    onSuccess: (preferences) => queryClient.setQueryData(appearanceKey, preferences),
    onError: (error) => {
      setNavigationLayout(appearanceQuery.data?.navigationLayout ?? "sidebar");
      toast.error(friendlyAuthError(error));
    },
  });
  const recordFirmModuleAccess = useServerFn(recordFirmClientModuleAccess);
  const title = useRouterState({
    select: (s) =>
      activeNavLabel(s.location.pathname, (s.location.search as Record<string, unknown>)["from"]),
  });

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    // Announce a new page without stealing focus on filter/search updates.
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => {
    if (isPending || !company?.id || !company.firm_access) return;
    void recordFirmModuleAccess({
      data: { companyId: company.id, moduleKey: firmAccessModuleKey(pathname) },
    }).catch(() => {
      // This is an audit enhancement. The data APIs still enforce their own RLS and permissions.
    });
  }, [company?.firm_access, company?.id, isPending, pathname, recordFirmModuleAccess]);

  // Read the saved sidebar state after mount so server and first client render agree.
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);
  useEffect(() => {
    if (appearanceQuery.isSuccess) {
      setNavigationLayout(appearanceQuery.data.navigationLayout);
    }
  }, [appearanceQuery.data, appearanceQuery.isSuccess]);
  function changeNavigationLayout(value: NavigationLayout) {
    setNavigationLayout(value);
    navigationLayoutMutation.mutate(value);
  }
  function toggleCollapsed() {
    setCollapsed((v) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, v ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !v;
    });
  }

  useKeyboardShortcut(
    user.id,
    "navigation.sidebar",
    () => {
      if (window.matchMedia("(min-width: 1024px)").matches) toggleCollapsed();
    },
    !transactionMode && navigationLayout === "sidebar",
  );

  usePdfViewerShortcuts(user.id, Boolean(company?.id) && !settingsPanel && !isPending);

  // Navigation shortcuts never abandon a transaction or embedded settings surface.
  useNavigationShortcuts(
    user.id,
    Boolean(company?.id) && !transactionMode && !settingsPanel && !isPending,
    usePurchaseRequisitionsEnabled(can("purchases.view")),
  );

  const isDemo = Boolean(company?.is_demo);
  const configurableTopLayout = navigationLayout === "top" && !transactionMode;

  return (
    <div
      className="min-h-screen bg-background"
      style={
        {
          "--lb-sidebar-current-width": collapsed
            ? "var(--lb-sidebar-width-collapsed)"
            : "var(--lb-sidebar-width)",
          ...(configurableTopLayout ? { "--lb-header-height": "3.5rem" } : {}),
        } as CSSProperties
      }
    >
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <aside
        aria-label="Sidebar"
        className={cn(
          "lb-premium-sidebar fixed inset-y-0 left-0 z-40 flex-col border-r border-sidebar-border/65 bg-sidebar transition-[width] duration-[var(--lb-duration-normal)] motion-reduce:transition-none print:hidden",
          workspaceSidebarVisibilityClass(workspaceMode, navigationLayout),
          collapsed ? "w-[var(--lb-sidebar-width-collapsed)]" : "w-[var(--lb-sidebar-width)]",
        )}
      >
        <div
          className={cn(
            "flex h-10 shrink-0 items-center px-2",
            collapsed ? "justify-center" : "justify-end",
          )}
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className="size-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </Button>
        </div>
        <NavList collapsed={collapsed} onExpand={() => setCollapsed(false)} />
        <SidebarFooter isDemo={isDemo} collapsed={collapsed} />
      </aside>

      <div
        data-workspace-profile={workspaceProfile}
        className={cn(
          "transition-[padding] duration-[var(--lb-duration-normal)] motion-reduce:transition-none print:pl-0",
          transactionMode || configurableTopLayout
            ? "pl-0"
            : collapsed
              ? "lg:pl-[var(--lb-sidebar-width-collapsed)]"
              : "lg:pl-[var(--lb-sidebar-width)]",
        )}
      >
        <header
          data-workspace-mode={workspaceMode}
          className={cn(
            "lb-workspace-topbar sticky top-0 z-30 flex h-[var(--lb-header-height)] min-h-[var(--lb-header-height)] flex-nowrap items-center gap-1 overflow-visible border-b border-border/80 bg-card/95 px-2 py-0 print:hidden sm:gap-1.5 sm:px-3 lg:px-5",
            configurableTopLayout && "gap-1 px-2 sm:gap-1.5 sm:px-3 lg:px-5",
            transactionMode && "gap-1 px-2 sm:px-3 lg:px-5",
          )}
        >
          {configurableTopLayout ? (
            <>
              <div className="flex min-h-10 w-full min-w-0 flex-nowrap items-center gap-1 sm:gap-2">
                <StreakBooksBrand toHome className="max-[480px]:hidden max-[640px]:max-w-[112px]" />
                <StreakBooksBrand toHome collapsed className="hidden max-[480px]:inline-flex" />
                <div
                  data-header-company-switcher
                  className="min-w-0 max-w-[min(24rem,30vw)] shrink max-[480px]:hidden"
                >
                  <CompanySwitcher compact userId={user.id} transactionMode={transactionMode} />
                </div>
                <div className="min-w-0 flex-1">
                  <GroupedTopNavigation />
                </div>
                <HeaderUtilityToolbar
                  companyId={company?.id ?? null}
                  user={user}
                  currentPath={pathname}
                  transactionMode={transactionMode}
                  navigationLayout={navigationLayout}
                  onNavigationLayoutChange={changeNavigationLayout}
                  navigationLayoutDisabled={
                    !appearanceQuery.isSuccess || navigationLayoutMutation.isPending
                  }
                />
              </div>
            </>
          ) : (
            <>
              {transactionMode ? (
                <>
                  <TransactionWorkspaceNavigation />
                  <div className="min-w-0 max-w-[min(24rem,30vw)] shrink max-[480px]:hidden">
                    <CompanySwitcher compact userId={user.id} transactionMode={transactionMode} />
                  </div>
                </>
              ) : (
                <>
                  <Sheet open={open} onOpenChange={setOpen}>
                    <SheetTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="lg:hidden"
                        aria-label="Open menu"
                      >
                        <Menu className="size-5" />
                      </Button>
                    </SheetTrigger>
                    <SheetContent
                      side="left"
                      className="lb-premium-sidebar w-72 border-0 bg-sidebar p-0"
                    >
                      <SheetTitle className="sr-only">Navigation</SheetTitle>
                      <div className="flex h-full flex-col pt-4">
                        <NavList onNavigate={() => setOpen(false)} />
                        <SidebarFooter isDemo={isDemo} />
                      </div>
                    </SheetContent>
                  </Sheet>
                  <div className="flex min-w-0 shrink items-center gap-2">
                    <StreakBooksBrand
                      toHome
                      className="max-[480px]:hidden max-[640px]:max-w-[112px]"
                    />
                    <StreakBooksBrand toHome collapsed className="hidden max-[480px]:inline-flex" />
                    <div className="max-[480px]:hidden">
                      <CompanySwitcher compact userId={user.id} transactionMode={transactionMode} />
                    </div>
                  </div>
                </>
              )}
              <HeaderUtilityToolbar
                companyId={company?.id ?? null}
                user={user}
                currentPath={pathname}
                transactionMode={transactionMode}
                navigationLayout={navigationLayout}
                onNavigationLayoutChange={changeNavigationLayout}
                navigationLayoutDisabled={
                  !appearanceQuery.isSuccess || navigationLayoutMutation.isPending
                }
              />
            </>
          )}
        </header>

        <Breadcrumbs fullBleed={!transactionMode && !configurableTopLayout} />

        <PlatformAnnouncements companyId={company?.id ?? null} />
        {company?.id ? <BillingAccessBanner companyId={company.id} /> : null}
        {!isPending && isDemo ? (
          <div
            role="status"
            className="border-b border-warning/30 bg-warning-soft px-4 py-2 print:hidden md:px-6"
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="warning">Demo Company</Badge>
              <span className="text-foreground">
                Sample data · Your live organisations are separate.
              </span>
              {can("demo.reset") ? (
                <Link
                  to="/settings"
                  search={{ section: "demo" }}
                  className="ml-auto rounded-sm text-sm font-medium underline underline-offset-4"
                >
                  Manage demo
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}

        <main
          ref={mainRef}
          key={`${user.id}:${company?.id ?? ""}`}
          id="main-content"
          aria-label={title}
          tabIndex={-1}
          className={cn(
            "lb-workspace-canvas mx-auto w-full min-w-0 max-w-[1600px] px-4 py-6 outline-none md:px-7 md:py-8 xl:px-9 print:max-w-none print:p-0",
            (transactionMode || configurableTopLayout) && "mx-0 max-w-none px-0 py-0",
          )}
        >
          {unsavedTransactionDialog}
          <SettingsSurface
            active={Boolean(settingsPanel && pathname !== "/settings")}
            detail={
              settingsPanel ? (
                <Suspense fallback={<LoadingState />}>
                  <InPlaceSettingsPanel panel={settingsPanel} />
                </Suspense>
              ) : null
            }
          >
            <WorkspaceSettingsShortcut pathname={pathname} />
            {children}
          </SettingsSurface>
        </main>
      </div>
    </div>
  );
}
