import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { parseAddonDetailSearch } from "@/lib/platform/addons";
import { PlatformAddonDetailScreen } from "@/screens/platform/addon-detail";

export const Route = createFileRoute("/_authenticated/platform/addons/$addonCode")({
  validateSearch: parseAddonDetailSearch,
  head: () => ({ meta: [{ title: "Add-on — StreakBooks Platform" }] }),
  component: AddonPage,
});

function AddonPage() {
  const { addonCode } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(addonCode)) {
    return (
      <EmptyState
        title="Add-on not found"
        description="This link does not identify an add-on. Return to Add-ons and choose one."
      />
    );
  }
  return (
    <PlatformAddonDetailScreen key={addonCode} addonCode={addonCode} tab={tab ?? "overview"} />
  );
}
