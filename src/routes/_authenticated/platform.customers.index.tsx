import { createFileRoute } from "@tanstack/react-router";
import { parseCustomerListSearch } from "@/lib/platform/customers";
import { PlatformCustomersScreen } from "@/screens/platform/customers";

export const Route = createFileRoute("/_authenticated/platform/customers/")({
  validateSearch: parseCustomerListSearch,
  head: () => ({ meta: [{ title: "Organisations — StreakBooks Platform" }] }),
  component: CustomersPage,
});

function CustomersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformCustomersScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
