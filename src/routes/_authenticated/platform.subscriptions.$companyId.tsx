import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { EmptyState } from "@/components/common/states";
import { parseSubscriptionDetailSearch } from "@/lib/platform/subscriptions";
import { PlatformSubscriptionDetailScreen } from "@/screens/platform/subscription-detail";

export const Route = createFileRoute("/_authenticated/platform/subscriptions/$companyId")({
  validateSearch: parseSubscriptionDetailSearch,
  head: () => ({ meta: [{ title: "Subscription — StreakBooks Platform" }] }),
  component: SubscriptionPage,
});

function SubscriptionPage() {
  const { companyId } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!z.string().uuid().safeParse(companyId).success) {
    return (
      <EmptyState
        title="Subscription not found"
        description="This link does not identify a business. Return to Subscriptions and choose a customer."
      />
    );
  }
  return (
    <PlatformSubscriptionDetailScreen
      key={companyId}
      companyId={companyId}
      tab={tab ?? "overview"}
    />
  );
}
