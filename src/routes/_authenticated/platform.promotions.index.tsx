import { createFileRoute } from "@tanstack/react-router";
import { parsePromotionListSearch } from "@/lib/platform/promotions";
import { PlatformPromotionsScreen } from "@/screens/platform/promotions";

export const Route = createFileRoute("/_authenticated/platform/promotions/")({
  validateSearch: parsePromotionListSearch,
  head: () => ({ meta: [{ title: "Promotions — StreakBooks Platform" }] }),
  component: PromotionsPage,
});

function PromotionsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformPromotionsScreen
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  );
}
