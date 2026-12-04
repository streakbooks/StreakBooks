import { createFileRoute } from "@tanstack/react-router";
import { PurchaseAgreementsScreen } from "@/screens/purchases/agreements";

export const Route = createFileRoute("/_authenticated/purchases/agreements")({
  head: () => ({ meta: [{ title: "Purchase agreements — StreakBooks" }] }),
  component: PurchaseAgreementsRoute,
  staticData: { moduleId: "purchases", pageKind: "list" },
});

function PurchaseAgreementsRoute() {
  return <PurchaseAgreementsScreen />;
}
