import { createFileRoute } from "@tanstack/react-router";
import { parseFeatureListSearch } from "@/lib/platform/product-catalogue";
import { PlatformFeaturesScreen } from "@/screens/platform/features";

export const Route = createFileRoute("/_authenticated/platform/features/")({
  validateSearch: parseFeatureListSearch,
  head: () => ({ meta: [{ title: "Feature catalogue — StreakBooks Platform" }] }),
  component: FeaturesPage,
});

function FeaturesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformFeaturesScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
