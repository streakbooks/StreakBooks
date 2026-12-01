import { createFileRoute } from "@tanstack/react-router";
import { parseAccessSearch } from "@/lib/platform/access";
import { PlatformAccessScreen } from "@/screens/platform/access";

export const Route = createFileRoute("/_authenticated/platform/access")({
  validateSearch: parseAccessSearch,
  head: () => ({ meta: [{ title: "Roles and permissions — StreakBooks Platform" }] }),
  component: AccessPage,
});

function AccessPage() {
  const { tab } = Route.useSearch();
  return <PlatformAccessScreen tab={tab ?? "staff"} />;
}
