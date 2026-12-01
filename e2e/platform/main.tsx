import { PlatformOperations } from "../../src/components/platform/PlatformOperations";
import { parseOpsSearch } from "../../src/lib/platform/operations";
import { PlatformAutomation } from "../../src/components/platform/PlatformAutomation";
import { parseAutomationSearch } from "../../src/lib/platform/automation";
import { useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { PlatformSearch } from "../../src/components/platform/PlatformSearch";
import { PlatformRecordDialog } from "../../src/components/platform/PlatformRecordDialog";
import { parsePlatformSearch, recordResource } from "../../src/lib/platform/navigation";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import {
  parseSubscriptionDetailSearch,
  parseSubscriptionSearch,
} from "../../src/lib/platform/subscriptions";
import { PlatformSubscriptionsScreen } from "../../src/screens/platform/subscriptions";
import { PlatformIndustriesScreen } from "../../src/screens/platform/industries";
import { PlatformIndustryDetailScreen } from "../../src/screens/platform/industry-detail";
import { PlatformFeaturesScreen } from "../../src/screens/platform/features";
import { PlatformFeatureDetailScreen } from "../../src/screens/platform/feature-detail";
import { PlatformPlansScreen } from "../../src/screens/platform/plans";
import { PlatformPlanDetailScreen } from "../../src/screens/platform/plan-detail";
import { PlatformAddonsScreen } from "../../src/screens/platform/addons";
import { PlatformAddonDetailScreen } from "../../src/screens/platform/addon-detail";
import { parseAddonDetailSearch, parseAddonListSearch } from "../../src/lib/platform/addons";
import { PlatformPromotionsScreen } from "../../src/screens/platform/promotions";
import { CommercialOffersCard } from "../../src/components/billing/CommercialOffersCard";
import { PlatformOverviewInsights } from "../../src/components/platform/PlatformOverviewInsights";
import { PlatformAccessScreen } from "../../src/screens/platform/access";
import { PlatformAuditScreen } from "../../src/screens/platform/audit";
import { parseAccessSearch, parseAuditSearch } from "../../src/lib/platform/access";
import { PlatformCustomersScreen } from "../../src/screens/platform/customers";
import { PlatformCustomerDetailScreen } from "../../src/screens/platform/customer-detail";
import {
  parseCustomerDetailSearch,
  parseCustomerListSearch,
} from "../../src/lib/platform/customers";
import { parseSettingsSearch } from "../../src/lib/settings/search-params";
import { PlatformPromotionDetailScreen } from "../../src/screens/platform/promotion-detail";
import {
  parsePromotionDetailSearch,
  parsePromotionListSearch,
} from "../../src/lib/platform/promotions";
import { parsePlanDetailSearch, parsePlanListSearch } from "../../src/lib/platform/plan-catalogue";
import {
  parseFeatureListSearch,
  parseIndustryDetailSearch,
} from "../../src/lib/platform/product-catalogue";
import { PlatformSubscriptionDetailScreen } from "../../src/screens/platform/subscription-detail";
import { useRouterState } from "@tanstack/react-router";
import {
  locateAdminPage,
  parseBillingSearch,
  visibleAreas,
} from "../../src/lib/platform/admin-areas";
import {
  PlatformAreaHeader,
  PlatformSidebarNav,
} from "../../src/components/platform/PlatformAreaNav";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PlatformCustomer360 } from "../../src/components/platform/PlatformCustomer360";
import { PlatformSupport } from "../../src/components/platform/PlatformSupport";
import { PlatformApprovals } from "../../src/components/platform/PlatformApprovals";
import type { PlatformContext } from "../../src/lib/platform/catalog";
import "../../src/styles.css";
const params = new URLSearchParams(location.search);
const readOnly = params.has("readonly");
const context: PlatformContext = {
  role: "platform_owner",
  userId: "00000000-0000-4000-8000-000000000001",
  permissions: readOnly ? ["support.view"] : ["support.view", "support.manage", "approvals.manage"],
};
const related = {
  members: [
    {
      user_id: "member-1",
      full_name: "Client One",
      email: "client@example.invalid",
      role: "owner",
      status: "active",
    },
  ],
  subscription: params.has("nosub")
    ? null
    : { plan: "growth", status: "trialing", interval: "month", trialEnds: "2030-11-03T12:00:00Z" },
  events: params.has("nobilling")
    ? null
    : [
        {
          event_type: "subscription.updated",
          provider: "stripe",
          created_at: "2026-11-02T10:00:00Z",
        },
      ],
};
export function FixtureSupport() {
  const [company, setCompany] = useState("");
  return (
    <>
      <PlatformSupport context={context} onRead={setCompany} />
      {company ? <p role="status">Diagnostic business selected: {company}</p> : null}
    </>
  );
}
export function FixtureHome() {
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <h1>Platform component fixture</h1>
      <p>Synthetic data; authorization verified separately in PostgreSQL.</p>
      {params.has("approvals") ? (
        <PlatformApprovals canManage={!readOnly} userId={context.userId} canGrant={false} />
      ) : (
        <>
          <PlatformCustomer360
            business={{
              id: "20000000-0000-4000-8000-000000000001",
              name: "Example Company",
              base_currency: "GBP",
              is_demo: false,
            }}
            related={related}
            canRequestSupport={!readOnly && !params.has("unavailable")}
          />
          <FixtureSupport />
        </>
      )}
    </main>
  );
}
const navigationContext = {
  ...context,
  permissions: readOnly
    ? ["support.view"]
    : [...context.permissions, "businesses.view", "users.view", "firms.view"],
};
const allPermissions = [
  "overview.view",
  "businesses.view",
  "firms.view",
  "users.view",
  "roles.view",
  "subscriptions.view",
  "billing.view",
  "accounting.view",
  "features.view",
  "integrations.view",
  "api.view",
  "monitoring.view",
  "audit.view",
  "support.view",
  "notifications.view",
  "settings.view",
  "approvals.view",
];
const shellPermissions = readOnly ? ["support.view"] : allPermissions;
/** The production sidebar and area tabs, driven by the real router location. */
export function FixtureShell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const areas = visibleAreas(shellPermissions);
  const located = locateAdminPage({ pathname, search });
  const area = located ? areas.find((a) => a.id === located.area.id) : undefined;
  return (
    <div className="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-4">
      <aside className="min-w-0">
        <PlatformSidebarNav areas={areas} activeAreaId={area?.id} />
      </aside>
      <div className="min-w-0 space-y-4">
        {area ? (
          <PlatformAreaHeader
            area={area}
            activePage={area.pages.find((p) => p.id === located?.page.id)}
          />
        ) : null}
        <Outlet />
      </div>
      <Toaster />
    </div>
  );
}
const root = createRootRoute({ component: FixtureShell });
const home = createRoute({ getParentRoute: () => root, path: "/", component: FixtureHome });
const platform = createRoute({
  getParentRoute: () => root,
  path: "/platform",
  validateSearch: parsePlatformSearch,
  component: FixturePlatform,
});
export function FixturePlatform() {
  const { section, record } = platform.useSearch();
  const navigate = platform.useNavigate();
  const resource = recordResource(section);
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-6">
      <h1>Platform navigation fixture</h1>
      <p>Synthetic data; production components and router.</p>
      <PlatformSearch context={navigationContext} />
      <p>{section} workspace</p>
      {resource && record ? (
        <PlatformRecordDialog
          resource={resource}
          id={record}
          context={navigationContext}
          onClose={() => void navigate({ search: { section }, replace: true })}
        />
      ) : null}
    </main>
  );
}
const operations = createRoute({
  getParentRoute: () => root,
  path: "/platform/operations",
  validateSearch: parseOpsSearch,
  component: FixtureOperations,
});
function FixtureOperations() {
  const search = operations.useSearch();
  const navigate = operations.useNavigate();
  return (
    <main className="mx-auto max-w-5xl p-6">
      <PlatformOperations
        {...search}
        onOpen={(item) => void navigate({ search: { ...search, item } })}
        onModule={(module) => void navigate({ search: { module } })}
        onClose={() => void navigate({ search: { ...search, item: undefined }, replace: true })}
      />
    </main>
  );
}
const automation = createRoute({
  getParentRoute: () => root,
  path: "/platform/automation",
  validateSearch: parseAutomationSearch,
  component: FixtureAutomation,
});
function FixtureAutomation() {
  const search = automation.useSearch();
  const navigate = automation.useNavigate();
  return (
    <main className="mx-auto max-w-5xl p-6">
      <PlatformAutomation
        {...search}
        onOpen={(item) => void navigate({ search: { ...search, item } })}
        onClose={() => void navigate({ search: { ...search, item: undefined }, replace: true })}
        onModule={(module) => void navigate({ search: { module } })}
      />
    </main>
  );
}
const billing = createRoute({
  getParentRoute: () => root,
  path: "/platform/billing",
  validateSearch: parseBillingSearch,
  component: FixtureBilling,
});
function FixtureBilling() {
  const { view } = billing.useSearch();
  return <p>Billing console: {view ?? "pricing"}</p>;
}
const subscriptions = createRoute({
  getParentRoute: () => root,
  path: "/platform/subscriptions",
  validateSearch: parseSubscriptionSearch,
  component: FixtureSubscriptions,
});
function FixtureSubscriptions() {
  const search = subscriptions.useSearch();
  const navigate = subscriptions.useNavigate();
  return (
    <PlatformSubscriptionsScreen
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  );
}
const subscription = createRoute({
  getParentRoute: () => root,
  path: "/platform/subscriptions/$companyId",
  validateSearch: parseSubscriptionDetailSearch,
  component: FixtureSubscription,
});
function FixtureSubscription() {
  const { companyId } = subscription.useParams();
  const { tab } = subscription.useSearch();
  return (
    <PlatformSubscriptionDetailScreen
      key={companyId}
      companyId={companyId}
      tab={tab ?? "overview"}
    />
  );
}
const industriesRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/industries",
  component: PlatformIndustriesScreen,
});
const industryRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/industries/$code",
  validateSearch: parseIndustryDetailSearch,
  component: FixtureIndustry,
});
function FixtureIndustry() {
  const { code } = industryRoute.useParams();
  const { tab } = industryRoute.useSearch();
  return <PlatformIndustryDetailScreen key={code} code={code} tab={tab ?? "overview"} />;
}
const featuresRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/features",
  validateSearch: parseFeatureListSearch,
  component: FixtureFeatures,
});
function FixtureFeatures() {
  const search = featuresRoute.useSearch();
  const navigate = featuresRoute.useNavigate();
  return (
    <PlatformFeaturesScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
const featureRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/features/$featureKey",
  component: FixtureFeature,
});
function FixtureFeature() {
  const { featureKey } = featureRoute.useParams();
  return <PlatformFeatureDetailScreen key={featureKey} featureKey={featureKey} />;
}
const plansRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/plans",
  validateSearch: parsePlanListSearch,
  component: FixturePlans,
});
function FixturePlans() {
  const search = plansRoute.useSearch();
  const navigate = plansRoute.useNavigate();
  return (
    <PlatformPlansScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
const planRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/plans/$planCode",
  validateSearch: parsePlanDetailSearch,
  component: FixturePlan,
});
function FixturePlan() {
  const { planCode } = planRoute.useParams();
  const { tab } = planRoute.useSearch();
  return <PlatformPlanDetailScreen key={planCode} planCode={planCode} tab={tab ?? "overview"} />;
}
const addonsRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/addons",
  validateSearch: parseAddonListSearch,
  component: FixtureAddons,
});
function FixtureAddons() {
  const search = addonsRoute.useSearch();
  const navigate = addonsRoute.useNavigate();
  return (
    <PlatformAddonsScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
const addonRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/addons/$addonCode",
  validateSearch: parseAddonDetailSearch,
  component: FixtureAddon,
});
function FixtureAddon() {
  const { addonCode } = addonRoute.useParams();
  const { tab } = addonRoute.useSearch();
  return (
    <PlatformAddonDetailScreen key={addonCode} addonCode={addonCode} tab={tab ?? "overview"} />
  );
}
const promotionsRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/promotions",
  validateSearch: parsePromotionListSearch,
  component: FixturePromotions,
});
function FixturePromotions() {
  const search = promotionsRoute.useSearch();
  const navigate = promotionsRoute.useNavigate();
  return (
    <PlatformPromotionsScreen
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  );
}
const promotionRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/promotions/$code",
  validateSearch: parsePromotionDetailSearch,
  component: FixturePromotion,
});
function FixturePromotion() {
  const { code } = promotionRoute.useParams();
  const { tab } = promotionRoute.useSearch();
  return <PlatformPromotionDetailScreen key={code} code={code} tab={tab ?? "overview"} />;
}
const accessRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/access",
  validateSearch: parseAccessSearch,
  component: () => <PlatformAccessScreen tab={accessRoute.useSearch().tab ?? "staff"} />,
});
const auditRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/audit",
  validateSearch: parseAuditSearch,
  component: FixtureAudit,
});
function FixtureAudit() {
  const search = auditRoute.useSearch();
  const navigate = auditRoute.useNavigate();
  return (
    <PlatformAuditScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
const insightsRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/insights",
  component: PlatformOverviewInsights,
});
const customersRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/customers",
  validateSearch: parseCustomerListSearch,
  component: FixtureCustomers,
});
function FixtureCustomers() {
  const search = customersRoute.useSearch();
  const navigate = customersRoute.useNavigate();
  return (
    <PlatformCustomersScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
const customerRoute = createRoute({
  getParentRoute: () => root,
  path: "/platform/customers/$companyId",
  validateSearch: parseCustomerDetailSearch,
  component: FixtureCustomer,
});
function FixtureCustomer() {
  const { companyId } = customerRoute.useParams();
  const { tab } = customerRoute.useSearch();
  return (
    <PlatformCustomerDetailScreen key={companyId} companyId={companyId} tab={tab ?? "overview"} />
  );
}
const customerOffersRoute = createRoute({
  getParentRoute: () => root,
  path: "/customer/offers",
  component: () => <CommercialOffersCard companyId="20000000-0000-4000-8000-0000000000a1" />,
});
// Stand-in for Settings: shows the pre-selected subscription flow an accepted offer opens.
const settingsRoute = createRoute({
  getParentRoute: () => root,
  path: "/settings",
  validateSearch: parseSettingsSearch,
  component: FixtureSettings,
});
function FixtureSettings() {
  const search = settingsRoute.useSearch();
  return (
    <p>
      Subscription flow: {search.section} plan={search.plan ?? "-"} interval=
      {search.interval ?? "-"} code={search.code ?? "-"}
    </p>
  );
}
const router = createRouter({
  routeTree: root.addChildren([
    home,
    platform,
    operations,
    automation,
    billing,
    subscriptions,
    subscription,
    industriesRoute,
    industryRoute,
    featuresRoute,
    featureRoute,
    plansRoute,
    planRoute,
    addonsRoute,
    addonRoute,
    promotionsRoute,
    promotionRoute,
    customerOffersRoute,
    settingsRoute,
    insightsRoute,
    customersRoute,
    customerRoute,
    accessRoute,
    auditRoute,
  ]),
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
