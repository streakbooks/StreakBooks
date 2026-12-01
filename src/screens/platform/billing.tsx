import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Navigate } from "@tanstack/react-router";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { ApiKeysAdmin } from "@/components/platform/billing/ApiKeysAdmin";
import { BillingAnalyticsAdmin } from "@/components/platform/billing/BillingAnalyticsAdmin";
import { CountryPricingAdmin } from "@/components/platform/billing/CountryPricingAdmin";
import { FinanceAdmin } from "@/components/platform/billing/FinanceAdmin";
import { FirmPartnerTiersAdmin } from "@/components/platform/billing/FirmPartnerTiersAdmin";
import { LegalDocumentsAdmin } from "@/components/platform/billing/LegalDocumentsAdmin";
import { PartnerProgramAdmin } from "@/components/platform/billing/PartnerProgramAdmin";
import { PaymentOperationsAdmin } from "@/components/platform/billing/PaymentOperationsAdmin";
import { PlanVersionsAdmin } from "@/components/platform/billing/PlanVersionsAdmin";
import { RazorpayStandardCheckout } from "@/components/platform/billing/RazorpayStandardCheckout";
import { SubscriptionAccessAdmin } from "@/components/platform/billing/SubscriptionAccessAdmin";
import { TrialManagementAdmin } from "@/components/platform/billing/TrialManagementAdmin";
import { adminAreas, relocatedBillingViews, type BillingView } from "@/lib/platform/admin-areas";
import { getPlatformContext } from "@/lib/platform/platform.functions";

const pageLabels = new Map(
  adminAreas.flatMap((area) =>
    area.pages.flatMap((page) =>
      page.target.kind === "billing" ? [[page.target.view, page.label] as const] : [],
    ),
  ),
);

/**
 * One commercial or billing console per page. These consoles used to be stacked
 * on a single long page; each now has its own address inside its area.
 */
export function PlatformBillingScreen({ view }: { view: BillingView }) {
  const load = useServerFn(getPlatformContext);
  const query = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => load(),
    staleTime: 30000,
    retry: false,
  });
  const title = pageLabels.get(view) ?? "Platform billing";

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not verify platform access" />;
  }
  if (!query.isSuccess) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Verifying platform access…
      </p>
    );
  }
  if (!query.data.permissions.includes("billing.view")) {
    return (
      <div role="alert" className="rounded-lg border bg-card p-6 text-sm">
        <h1 className="mb-1 text-lg font-semibold">{title}</h1>
        Your platform role does not include billing access. Ask a platform owner if you need it.
      </div>
    );
  }

  const owner = query.data.role === "platform_owner";
  const editor = owner || query.data.role === "platform_finance";

  return (
    <div className="space-y-6">
      <h1 className="sr-only">{title}</h1>
      {view === "pricing" ? (
        <>
          <CountryPricingAdmin canEdit={editor} />
          <PlanVersionsAdmin canEdit={editor} isOwner={owner} />
        </>
      ) : view === "promotions" ? (
        <Navigate to={relocatedBillingViews.promotions} replace />
      ) : view === "partners" ? (
        <>
          <PartnerProgramAdmin canEdit={editor} isOwner={owner} />
          <FirmPartnerTiersAdmin canEdit={editor} />
        </>
      ) : view === "legal" ? (
        <LegalDocumentsAdmin canEdit={editor} isOwner={owner} />
      ) : view === "trials" ? (
        <TrialManagementAdmin canEdit={editor} />
      ) : view === "customer-access" ? (
        <SubscriptionAccessAdmin canEdit={editor} />
      ) : view === "payments" ? (
        <>
          <PaymentOperationsAdmin canEdit={editor} isOwner={owner} />
          {editor ? <RazorpayStandardCheckout /> : null}
        </>
      ) : view === "finance" ? (
        <FinanceAdmin canEdit={editor} isOwner={owner} />
      ) : view === "api-keys" ? (
        <ApiKeysAdmin isOwner={owner} />
      ) : (
        <BillingAnalyticsAdmin />
      )}
    </div>
  );
}
