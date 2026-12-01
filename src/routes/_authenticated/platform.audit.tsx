import { createFileRoute } from "@tanstack/react-router";
import { parseAuditSearch } from "@/lib/platform/access";
import { PlatformAuditScreen } from "@/screens/platform/audit";

export const Route = createFileRoute("/_authenticated/platform/audit")({
  validateSearch: parseAuditSearch,
  head: () => ({ meta: [{ title: "Audit log — StreakBooks Platform" }] }),
  component: AuditPage,
});

function AuditPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlatformAuditScreen search={search} onSearch={(next) => void navigate({ search: next })} />
  );
}
