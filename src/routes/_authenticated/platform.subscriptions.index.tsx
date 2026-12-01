import { createFileRoute } from "@tanstack/react-router";
import { parseSubscriptionSearch } from "@/lib/platform/subscriptions";
import { PlatformSubscriptionsScreen } from "@/screens/platform/subscriptions";

export const Route = createFileRoute("/_authenticated/platform/subscriptions/")({
  validateSearch: parseSubscriptionSearch,
  head: () => ({ meta: [{ title: "Subscriptions — StreakBooks Platform" }] }),
  component: SubscriptionsPage,
});

function SubscriptionsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformSubscriptionsScreen
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  );
}
