import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { parseIndustryDetailSearch } from "@/lib/platform/product-catalogue";
import { PlatformIndustryDetailScreen } from "@/screens/platform/industry-detail";

export const Route = createFileRoute("/_authenticated/platform/industries/$code")({
  validateSearch: parseIndustryDetailSearch,
  head: () => ({ meta: [{ title: "Industry — StreakBooks Platform" }] }),
  component: IndustryPage,
});

function IndustryPage() {
  const { code } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(code)) {
    return (
      <EmptyState
        title="Industry not found"
        description="This link does not identify an industry. Return to Industries and choose one."
      />
    );
  }
  return <PlatformIndustryDetailScreen key={code} code={code} tab={tab ?? "overview"} />;
}
