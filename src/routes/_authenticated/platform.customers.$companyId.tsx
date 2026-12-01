import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { parseCustomerDetailSearch } from "@/lib/platform/customers";
import { PlatformCustomerDetailScreen } from "@/screens/platform/customer-detail";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_authenticated/platform/customers/$companyId")({
  validateSearch: parseCustomerDetailSearch,
  head: () => ({ meta: [{ title: "Organisation — StreakBooks Platform" }] }),
  component: CustomerPage,
});

function CustomerPage() {
  const { companyId } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!uuid.test(companyId)) {
    return (
      <EmptyState
        title="Organisation not found"
        description="This link does not identify an organisation. Return to Organisations and choose one."
      />
    );
  }
  return (
    <PlatformCustomerDetailScreen key={companyId} companyId={companyId} tab={tab ?? "overview"} />
  );
}
