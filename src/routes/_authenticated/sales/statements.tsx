import { createFileRoute } from "@tanstack/react-router";

import { Statements } from "@/screens/sales/statements";
import { UUID_RE } from "@/lib/company-validation";

export const Route = createFileRoute("/_authenticated/sales/statements")({
  head: () => ({ meta: [{ title: "Customer statements — StreakBooks" }] }),
  validateSearch: (search: Record<string, unknown>) => ({
    contactId:
      typeof search["contactId"] === "string" && UUID_RE.test(search["contactId"])
        ? search["contactId"]
        : undefined,
  }),
  component: StatementsRoute,
});

function StatementsRoute() {
  const { contactId } = Route.useSearch();
  return <Statements initialContactId={contactId} />;
}
