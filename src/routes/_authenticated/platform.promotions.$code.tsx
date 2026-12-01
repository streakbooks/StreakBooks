import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@/components/common/states";
import { parsePromotionDetailSearch } from "@/lib/platform/promotions";
import { PlatformPromotionDetailScreen } from "@/screens/platform/promotion-detail";

export const Route = createFileRoute("/_authenticated/platform/promotions/$code")({
  validateSearch: parsePromotionDetailSearch,
  head: () => ({ meta: [{ title: "Promo code — StreakBooks Platform" }] }),
  component: PromotionPage,
});

function PromotionPage() {
  const { code } = Route.useParams();
  const { tab } = Route.useSearch();
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    return (
      <EmptyState
        title="Promo code not found"
        description="This link does not identify a promo code. Return to Promotions and choose one."
      />
    );
  }
  return <PlatformPromotionDetailScreen key={code} code={code} tab={tab ?? "overview"} />;
}
