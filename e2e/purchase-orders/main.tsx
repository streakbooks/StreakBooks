import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PurchaseOrderDetailScreen } from "../../src/screens/purchases/orders.detail";
import { GlobalSearch } from "../../src/components/layout/GlobalSearch";
import { Route as OrdersRoute } from "../../src/routes/_authenticated/purchases/orders.index";
const OrdersList = OrdersRoute.options.component!;
import { Toaster } from "../../src/components/ui/sonner";
import "../../src/styles.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <header className="flex justify-end p-2">
      <GlobalSearch />
    </header>
    <main className="p-4">
      {location.search.includes("list=1") ? (
        <OrdersList />
      ) : (
        <PurchaseOrderDetailScreen companyId="company" orderId="order" />
      )}
    </main>
    <Toaster />
  </QueryClientProvider>,
);
