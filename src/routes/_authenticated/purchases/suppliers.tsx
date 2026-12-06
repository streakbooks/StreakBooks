import { createFileRoute } from "@tanstack/react-router";
import { PurchaseSuppliersScreen } from "@/screens/purchases/suppliers";

export const Route = createFileRoute("/_authenticated/purchases/suppliers")({
  head: () => ({ meta: [{ title: "Suppliers — StreakBooks" }] }),
  component: PurchaseSuppliersScreen,
});
