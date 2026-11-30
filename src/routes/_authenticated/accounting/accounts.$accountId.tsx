import { createFileRoute } from "@tanstack/react-router";
import { ChartAccountDetailPage } from "@/screens/accounting/account-detail";

export const Route = createFileRoute("/_authenticated/accounting/accounts/$accountId")({
  head: () => ({
    meta: [{ title: "Account — StreakBooks" }],
  }),
  component: ChartAccountDetailRoute,
});

function ChartAccountDetailRoute() {
  const { accountId } = Route.useParams();
  return <ChartAccountDetailPage accountId={accountId} />;
}
