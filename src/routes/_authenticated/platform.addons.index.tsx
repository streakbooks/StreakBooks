import { createFileRoute } from "@tanstack/react-router";
import { parseAddonListSearch } from "@/lib/platform/addons";
import { PlatformAddonsScreen } from "@/screens/platform/addons";

export const Route = createFileRoute("/_authenticated/platform/addons/")({
  validateSearch: parseAddonListSearch,
  head: () => ({ meta: [{ title: "Add-ons — StreakBooks Platform" }] }),
  component: AddonsPage,
});

function AddonsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformAddonsScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
