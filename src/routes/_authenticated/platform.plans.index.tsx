import { createFileRoute } from "@tanstack/react-router";
import { parsePlanListSearch } from "@/lib/platform/plan-catalogue";
import { PlatformPlansScreen } from "@/screens/platform/plans";

export const Route = createFileRoute("/_authenticated/platform/plans/")({
  validateSearch: parsePlanListSearch,
  head: () => ({ meta: [{ title: "Plans — StreakBooks Platform" }] }),
  component: PlansPage,
});

function PlansPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformPlansScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
