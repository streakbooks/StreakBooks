import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCanDo } from "@/hooks/use-can";
import { useFormat } from "@/hooks/use-format";
import { listPayments } from "@/lib/purchases/purchases.functions";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { ListSkeleton, EmptyState } from "@/components/common/states";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { ListToolbar } from "@/components/common/ListTools";
import { useState } from "react";
import { useDebounced } from "@/hooks/use-debounced";
import { fromMinorUnits } from "@/lib/accounting/money";
import { Button } from "@/components/ui/button";
import { TableCard } from "@/components/common/table-card";
import { StatusBadge } from "@/components/common/stat-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const queues = {
  all: "All payments",
  unallocated: "Unallocated",
  paid: "Paid",
  void: "Void",
  draft: "Draft",
};

export const Route = createFileRoute("/_authenticated/purchases/payments/")({
  head: () => ({ meta: [{ title: "Supplier payments — StreakBooks" }] }),
  component: PaymentsList,
  validateSearch: (input: Record<string, unknown>): { queue?: string } => {
    const queue = input["queue"];
    return typeof queue === "string" && Object.hasOwn(queues, queue) ? { queue } : {};
  },
});

function PaymentsList() {
  const { company } = useActiveCompany();
  const { queue = "all" } = Route.useSearch();
  return <PaymentsWorkspace key={company?.id + ":" + queue} queue={queue} />;
}
function PaymentsWorkspace({ queue }: { queue: string }) {
  const { company } = useActiveCompany();
  const fmt = useFormat();
  const canPay = useCanDo("purchases.payment");
  const fetchPayments = useServerFn(listPayments);
  const companyId = company?.id;
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 250);
  const query = useQuery({
    queryKey: ["payments", companyId, queue, q, page],
    enabled: Boolean(companyId),
    queryFn: () => fetchPayments({ data: { companyId: companyId!, queue, q, page } }),
  });

  const rows = query.data?.rows ?? [];
  const total = query.data?.total ?? 0;

  if (!companyId) return <EmptyState title="No organisation" description="Select a company." />;

  const newPayment = canPay ? (
    <Button size="sm" asChild>
      <Link to="/purchases/payments/new">New payment</Link>
    </Button>
  ) : undefined;

  return (
    <ListWorkspace
      title="Supplier payments"
      description="Full or partial payments allocated to authorised bills. Overpayments remain unallocated on the payment."
      actions={
        canPay ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link to="/purchases/payments/batch">Batch payment</Link>
            </Button>
            {newPayment}
          </div>
        ) : undefined
      }
    >
      <nav aria-label="Payment filters" className="mb-3 flex flex-wrap gap-1">
        {Object.entries(queues).map(([value, label]) => (
          <Button key={value} size="sm" variant={queue === value ? "secondary" : "ghost"} asChild>
            <Link
              to="/purchases/payments"
              search={value === "all" ? {} : { queue: value }}
              aria-current={queue === value ? "page" : undefined}
            >
              {label}
            </Link>
          </Button>
        ))}
      </nav>
      <ListToolbar
        query={search}
        onQuery={(value) => {
          setSearch(value);
          setPage(1);
        }}
        shown={rows.length}
        total={total}
        placeholder="Search supplier, reference, date or currency"
        exportCsv={
          query.isSuccess && search === q && rows.length
            ? {
                company: company?.name ?? "",
                title: "Supplier payments — current page",
                currency: "Per row",
                headers: [
                  "Date",
                  "Supplier",
                  "Reference",
                  "Status",
                  "Currency",
                  "Amount",
                  "Unallocated",
                ],
                rows: rows.map((r) => [
                  r.payment_date,
                  r.contacts?.name ?? "",
                  r.reference ?? "",
                  r.status,
                  r.currency_code,
                  fromMinorUnits(BigInt(r.amount_minor), r.currency_code),
                  fromMinorUnits(BigInt(r.unallocated_minor), r.currency_code),
                ]),
              }
            : undefined
        }
      />
      {query.isPending ? (
        <ListSkeleton />
      ) : query.isError ? (
        <QueryErrorState queries={[query]} title="Could not load payments" />
      ) : !query.isSuccess ? (
        <ListSkeleton />
      ) : total === 0 && !search && queue === "all" ? (
        <EmptyState
          title="No payments"
          description={
            canPay ? "Record a payment against open bills." : "Supplier payments will appear here."
          }
          action={newPayment}
        />
      ) : (
        <>
          <div className="mb-3 flex items-center gap-2 text-sm">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span role="status">
              Page {page} · {total} payments
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page * 25 >= total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Currency</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Unallocated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={6}>No payments match these filters.</TableCell>
                  </TableRow>
                )}
                {rows.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link
                        to="/purchases/payments/$paymentId"
                        params={{ paymentId: p.id }}
                        className="block w-full rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {fmt.date(p.payment_date)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link
                        to="/purchases/payments/$paymentId"
                        params={{ paymentId: p.id }}
                        className="block w-full rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {p.contacts?.name ?? "—"}
                        {p.reference && (
                          <span className="block text-xs text-muted-foreground">{p.reference}</span>
                        )}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link
                        to="/purchases/payments/$paymentId"
                        params={{ paymentId: p.id }}
                        className="block w-full rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <StatusBadge status={p.status} />
                      </Link>
                    </TableCell>
                    <TableCell>{p.currency_code}</TableCell>
                    <TableCell className="money">
                      <Link
                        to="/purchases/payments/$paymentId"
                        params={{ paymentId: p.id }}
                        className="block w-full rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {fmt.money(p.amount_minor, p.currency_code)}
                      </Link>
                    </TableCell>
                    <TableCell className="money">
                      <Link
                        to="/purchases/payments/$paymentId"
                        params={{ paymentId: p.id }}
                        className="block w-full rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {fmt.money(p.unallocated_minor, p.currency_code)}
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </>
      )}
    </ListWorkspace>
  );
}
