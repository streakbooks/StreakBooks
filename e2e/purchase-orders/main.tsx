import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PurchaseOrderDetailScreen } from "../../src/screens/purchases/orders.detail";
import { GlobalSearch } from "../../src/components/layout/GlobalSearch";
import { WorkflowMenuEntries } from "../../src/components/layout/WorkflowMenuEntries";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from "../../src/components/ui/dropdown-menu";
import { visiblePrimaryNavigation } from "../../src/lib/nav";
import { useCan } from "./context";
import { Route as OrdersRoute } from "../../src/routes/_authenticated/purchases/orders.index";
const OrdersList = OrdersRoute.options.component!;
import { Route as PaymentsRoute } from "../../src/routes/_authenticated/purchases/payments.index";
const PaymentsList = PaymentsRoute.options.component!;
import { Toaster } from "../../src/components/ui/sonner";
import "../../src/styles.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
export function TestMenu() {
  const { can } = useCan();
  const menu = visiblePrimaryNavigation(can).find((item) => item.id === "purchases");
  return menu ? (
    <DropdownMenu>
      <DropdownMenuTrigger>Purchases</DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56">
        <WorkflowMenuEntries
          menu={menu}
          pathname="/purchases/orders/order"
          compact={window.innerWidth < 800}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <header className="flex justify-end p-2">
      {location.search.includes("menu=1") && <TestMenu />}
      <GlobalSearch />
    </header>
    <main className="p-4">
      {location.search.includes("payments=1") ? (
        <PaymentsList />
      ) : location.search.includes("list=1") ? (
        <OrdersList />
      ) : (
        <PurchaseOrderDetailScreen companyId="company" orderId="order" />
      )}
    </main>
    <Toaster />
  </QueryClientProvider>,
);
