import { createFileRoute } from "@tanstack/react-router";
import { PurchaseRfqsScreen } from "@/screens/purchases/rfqs";

export const Route = createFileRoute("/_authenticated/purchases/rfqs")({
  head: () => ({ meta: [{ title: "Requests for quotation — StreakBooks" }] }),
  component: PurchaseRfqsRoute,
  staticData: {
    moduleId: "purchases",
    pageKind: "list",
  },
});

function PurchaseRfqsRoute() {
  return <PurchaseRfqsScreen />;
}
