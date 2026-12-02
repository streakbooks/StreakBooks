import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PurchasesRequisitionsScreen } from "@/screens/purchases/requisitions";

export const Route = createFileRoute("/_authenticated/purchases/requisitions/new")({
  head: () => ({ meta: [{ title: "New purchase requisition — StreakBooks" }] }),
  component: NewRequisitionRoute,
});

function NewRequisitionRoute() {
  const navigate = useNavigate();
  return (
    <PurchasesRequisitionsScreen
      forceCreate
      onCreateClosed={() => void navigate({ to: "/purchases/requisitions" })}
    />
  );
}
