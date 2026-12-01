import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { parsePlanDetailSearch } from "@/lib/platform/plan-catalogue";
import { PlatformPlanDetailScreen } from "@/screens/platform/plan-detail";

export const Route = createFileRoute("/_authenticated/platform/plans/$planCode")({
  validateSearch: parsePlanDetailSearch,
  head: () => ({ meta: [{ title: "Plan — StreakBooks Platform" }] }),
  component: PlanPage,
});

function PlanPage() {
  const { planCode } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(planCode)) {
    return (
      <EmptyState
        title="Plan not found"
        description="This link does not identify a plan. Return to Plans and choose one."
      />
    );
  }
  return <PlatformPlanDetailScreen key={planCode} planCode={planCode} tab={tab ?? "overview"} />;
}
