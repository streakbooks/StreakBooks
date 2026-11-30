import { createFileRoute } from "@tanstack/react-router";
import { ChartAccountDetailPage } from "@/screens/accounting/account-detail";

export const Route = createFileRoute("/_authenticated/accounting/accounts/$accountId")({
  head: () => ({
    meta: [{ title: "Account — Chart of accounts — StreakBooks" }],
  }),
  component: ChartAccountDetailRoute,
  staticData: {
    moduleId: "accounting",
    pageKind: "record",
  },
});

function ChartAccountDetailRoute() {
  const { accountId } = Route.useParams();
  return <ChartAccountDetailPage accountId={accountId} />;
}
