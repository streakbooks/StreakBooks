import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { PlatformFeatureDetailScreen } from "@/screens/platform/feature-detail";

export const Route = createFileRoute("/_authenticated/platform/features/$featureKey")({
  head: () => ({ meta: [{ title: "Feature — StreakBooks Platform" }] }),
  component: FeaturePage,
});

function FeaturePage() {
  const { featureKey } = Route.useParams();
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(featureKey)) {
    return (
      <EmptyState
        title="Feature not found"
        description="This link does not identify a feature. Return to the feature catalogue and choose one."
      />
    );
  }
  return <PlatformFeatureDetailScreen key={featureKey} featureKey={featureKey} />;
}
