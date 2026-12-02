import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ExpenseManagementClaimsPage } from "@/screens/expense-management/claims";

export const Route = createFileRoute("/_authenticated/expense-management/my-expenses/new")({
  head: () => ({ meta: [{ title: "New expense claim — StreakBooks" }] }),
  component: NewExpenseClaimRoute,
});

function NewExpenseClaimRoute() {
  const navigate = useNavigate();
  return (
    <ExpenseManagementClaimsPage
      mode="my-expenses"
      forceCreate
      onCancel={() =>
        void navigate({ to: "/expense-management/$section", params: { section: "my-expenses" } })
      }
    />
  );
}
