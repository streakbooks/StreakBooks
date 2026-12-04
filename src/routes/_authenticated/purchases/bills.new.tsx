import { createFileRoute } from "@tanstack/react-router";

import { NewBill } from "@/screens/purchases/bills.new";

export const Route = createFileRoute("/_authenticated/purchases/bills/new")({
  validateSearch: (raw: Record<string, unknown>): { upload?: boolean } =>
    raw["upload"] === true || raw["upload"] === "1" || raw["upload"] === "true"
      ? { upload: true }
      : {},
  head: () => ({ meta: [{ title: "New bill — StreakBooks" }] }),
  component: NewBillRoute,
});

function NewBillRoute() {
  const { upload = false } = Route.useSearch();
  return <NewBill uploadFirst={upload} />;
}
