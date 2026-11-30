import { createFileRoute } from "@tanstack/react-router";
import { parseBillingSearch } from "@/lib/platform/admin-areas";
import { PlatformBillingScreen } from "@/screens/platform/billing";

export const Route = createFileRoute("/_authenticated/platform/billing")({
  validateSearch: parseBillingSearch,
  head: () => ({ meta: [{ title: "Platform commerce — StreakBooks" }] }),
  component: PlatformBillingPage,
});

function PlatformBillingPage() {
  const { view } = Route.useSearch();
  return <PlatformBillingScreen view={view ?? "pricing"} />;
}
