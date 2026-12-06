import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCanDo } from "@/hooks/use-can";
import { useFormat } from "@/hooks/use-format";
import { getSupplierPerformance } from "@/lib/purchases/supplier-performance.functions";
import { listSuppliers } from "@/lib/purchases/purchases.functions";
import { EmptyState, LoadingState } from "@/components/common/states";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function PurchaseSuppliersScreen() {
  const { company, isPending } = useActiveCompany();
  if (isPending) return <LoadingState />;
  if (!company) return <EmptyState title="No organisation" description="Select a company." />;
  return <SuppliersWorkspace key={company.id} companyId={company.id} />;
}

function SuppliersWorkspace({ companyId }: { companyId: string }) {
  const fmt = useFormat();
  const canManage = useCanDo("contacts.manage");
  const [search, setSearch] = useState("");
  const fetchSuppliers = useServerFn(listSuppliers);
  const fetchPerformance = useServerFn(getSupplierPerformance);
  const suppliers = useQuery({
    queryKey: ["purchases-suppliers", companyId, search],
    queryFn: () => fetchSuppliers({ data: { companyId, ...(search ? { q: search } : {}) } }),
  });
  const performance = useQuery({
    queryKey: ["purchases-supplier-performance", companyId],
    queryFn: () => fetchPerformance({ data: { companyId } }),
  });
  const createSupplier = canManage ? (
    <Button size="sm" asChild>
      <Link to="/contacts/new" search={{ kind: "supplier" }}>
        New supplier
      </Link>
    </Button>
  ) : undefined;

  return (
    <Tabs defaultValue="directory" className="space-y-4">
      <TabsList aria-label="Supplier views">
        <TabsTrigger value="directory">Supplier directory</TabsTrigger>
        <TabsTrigger value="performance">Performance</TabsTrigger>
      </TabsList>
      <TabsContent value="directory">
        <ListWorkspace
          title="Suppliers"
          description="Supplier contacts, payment terms and tax identifiers used on bills and payments. Create the full profile in Contacts."
          actions={createSupplier}
          toolbar={
            <Input
              aria-label="Search suppliers"
              className="max-w-sm"
              placeholder="Search suppliers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          }
        >
          {suppliers.isPending ? (
            <LoadingState />
          ) : suppliers.isError ? (
            <QueryErrorState queries={[suppliers]} title="Could not load suppliers" />
          ) : !suppliers.data?.length ? (
            <EmptyState
              title="No suppliers"
              description="Create a supplier contact, then use them on bills and payments."
              action={createSupplier}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Terms</TableHead>
                    <TableHead>Tax #</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.data.map((supplier) => (
                    <TableRow key={supplier.id}>
                      <TableCell>
                        <Link
                          to="/contacts/$contactId"
                          params={{ contactId: supplier.id }}
                          className="font-medium underline-offset-2 hover:underline"
                        >
                          {supplier.name}
                        </Link>
                      </TableCell>
                      <TableCell>{supplier.email || "—"}</TableCell>
                      <TableCell>{fmt.number(supplier.payment_terms_days ?? 0)} days</TableCell>
                      <TableCell>{supplier.tax_number || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </ListWorkspace>
      </TabsContent>
      <TabsContent value="performance">
        <ListWorkspace
          title="Supplier performance"
          description="Rolling 12-month delivery measures from purchase orders and receipt records. On-time delivery scores only fully received orders with an expected date."
          insights={
            performance.data ? (
              <p className="text-sm text-muted-foreground">
                {performance.data.fromDate} to {performance.data.asOfDate}
                {performance.data.truncated
                  ? " · Some source rows were capped; review before supplier decisions."
                  : ""}
              </p>
            ) : undefined
          }
        >
          {performance.isPending ? (
            <LoadingState />
          ) : performance.isError ? (
            <QueryErrorState queries={[performance]} title="Could not load supplier performance" />
          ) : !performance.data?.rows.length ? (
            <EmptyState
              title="No delivery history yet"
              description="Sent and partially received purchase orders from the last 12 months will appear here."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Supplier</TableHead>
                    <TableHead className="text-right">Orders</TableHead>
                    <TableHead className="text-right">Fill rate</TableHead>
                    <TableHead className="text-right">On time</TableHead>
                    <TableHead className="text-right">Late open</TableHead>
                    <TableHead className="text-right">Avg lead time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {performance.data.rows.map((row) => (
                    <TableRow key={row.supplierId}>
                      <TableCell>
                        <Link
                          to="/contacts/$contactId"
                          params={{ contactId: row.supplierId }}
                          className="font-medium underline-offset-2 hover:underline"
                        >
                          {row.supplierName}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.number(row.orderCount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.fillRatePercent === null ? "—" : `${row.fillRatePercent.toFixed(1)}%`}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.onTimeRatePercent === null
                          ? "—"
                          : `${row.onTimeRatePercent.toFixed(1)}%`}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.number(row.lateOpenOrderCount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.averageLeadTimeDays === null
                          ? "—"
                          : `${fmt.number(row.averageLeadTimeDays)} days`}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </ListWorkspace>
      </TabsContent>
    </Tabs>
  );
}
