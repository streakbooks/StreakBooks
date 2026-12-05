import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCan } from "@/hooks/use-can";
import { useFormat } from "@/hooks/use-format";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { listAccounts } from "@/lib/accounting/accounting.functions";
import { listSuppliers } from "@/lib/purchases/purchases.functions";
import {
  emptyOrderLine,
  orderLinesFromForm,
  type PurchaseOrderLineForm,
} from "@/lib/purchases/purchase-order";
import {
  getPurchaseAgreement,
  listPurchaseAgreements,
  managePurchaseAgreement,
  purchaseAgreementStatuses,
  savePurchaseAgreement,
  type PurchaseAgreement,
  type PurchaseAgreementStatus,
  type PurchaseAgreementType,
} from "@/lib/purchases/agreements.functions";
import { OrderEntryLines } from "@/components/orders/OrderEntryLines";
import { ContactLookup } from "@/components/lookup";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function today() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function PurchaseAgreementsScreen() {
  const { company, isPending } = useActiveCompany();
  if (isPending) return <LoadingState />;
  if (!company)
    return (
      <EmptyState
        title="No organisation"
        description="Select an organisation to manage purchasing agreements."
      />
    );
  return (
    <AgreementsWorkspace key={company.id} companyId={company.id} currency={company.base_currency} />
  );
}

function AgreementsWorkspace({ companyId, currency }: { companyId: string; currency: string }) {
  const { can } = useCan();
  const fmt = useFormat();
  const client = useQueryClient();
  const fetchList = useServerFn(listPurchaseAgreements);
  const fetchDetail = useServerFn(getPurchaseAgreement);
  const save = useServerFn(savePurchaseAgreement);
  const manage = useServerFn(managePurchaseAgreement);
  const [status, setStatus] = useState<PurchaseAgreementStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const listQuery = useQuery({
    queryKey: ["purchase-agreements", companyId, status, search],
    enabled: can("purchases.view"),
    queryFn: () => fetchList({ data: { companyId, status, search } }),
  });
  const detailQuery = useQuery({
    queryKey: ["purchase-agreement", companyId, selectedId],
    enabled: Boolean(selectedId) && can("purchases.view"),
    queryFn: () => fetchDetail({ data: { companyId, id: selectedId! } }),
  });
  const suppliersQuery = useQuery({
    queryKey: ["purchase-agreement-suppliers", companyId],
    enabled: can("purchases.view"),
    queryFn: () => listSuppliers({ data: { companyId } }),
  });
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof manage>[0]["data"]) => manage({ data }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ["purchase-agreements", companyId] });
      await client.invalidateQueries({ queryKey: ["purchase-agreement", companyId, selectedId] });
      if (result.purchase_order_id)
        await client.invalidateQueries({ queryKey: ["purchase-orders", companyId] });
      toast.success(
        result.purchase_order_id
          ? "Draft purchase order released from agreement"
          : "Agreement updated",
      );
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const saveMutation = useMutation({
    mutationFn: (data: Parameters<typeof save>[0]["data"]) => save({ data }),
    onSuccess: async (row) => {
      setCreateOpen(false);
      setSelectedId(row.id);
      await client.invalidateQueries({ queryKey: ["purchase-agreements", companyId] });
      toast.success("Agreement draft saved");
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });

  if (!can("purchases.view"))
    return (
      <EmptyState
        title="Access restricted"
        description="Purchase viewing permission is required."
      />
    );
  if (selectedId) {
    if (detailQuery.isPending) return <LoadingState />;
    if (detailQuery.isError)
      return <QueryErrorState queries={[detailQuery]} title="Could not load agreement" />;
    if (detailQuery.data)
      return (
        <AgreementDetail
          agreement={detailQuery.data}
          suppliers={(suppliersQuery.data ?? []).map((supplier) => ({
            id: supplier.id,
            name: supplier.name,
          }))}
          canDraft={can("purchases.draft")}
          canActivate={can("purchases.authorise")}
          busy={mutation.isPending}
          money={(amount, code) => fmt.money(amount, code)}
          onBack={() => setSelectedId(null)}
          onManage={(action, extra) =>
            mutation.mutate({
              companyId,
              id: detailQuery.data!.id,
              version: detailQuery.data!.version,
              action,
              ...extra,
            })
          }
        />
      );
  }
  return (
    <>
      <ListWorkspace
        title="Purchase agreements"
        description="Manage negotiated blanket quantities and reusable order templates. Releases create draft purchase orders; they never post accounting entries."
        actions={
          can("purchases.draft") ? (
            <Button onClick={() => setCreateOpen(true)}>New agreement</Button>
          ) : undefined
        }
        toolbar={
          <div className="flex flex-wrap gap-3">
            <Input
              aria-label="Search agreements"
              placeholder="Search agreement number"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="sm:max-w-sm"
            />
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as PurchaseAgreementStatus | "all")}
            >
              <SelectTrigger className="w-48" aria-label="Agreement status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {/* lookup-fixed-enum: Purchase agreement lifecycle statuses. */}
                {purchaseAgreementStatuses.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      >
        {listQuery.isPending ? (
          <LoadingState />
        ) : listQuery.isError ? (
          <QueryErrorState queries={[listQuery]} title="Could not load agreements" />
        ) : !listQuery.data?.length ? (
          <EmptyState
            title="No purchase agreements"
            description={
              search || status !== "all"
                ? "Change the search or status filter."
                : "Create a blanket agreement or reusable template to standardise future orders."
            }
            action={
              can("purchases.draft") ? (
                <Button onClick={() => setCreateOpen(true)}>New agreement</Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agreement</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Validity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Catalog total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listQuery.data.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <button
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => setSelectedId(row.id)}
                      >
                        {row.agreement_number} · {row.title}
                      </button>
                    </TableCell>
                    <TableCell>{row.agreement_type}</TableCell>
                    <TableCell>{row.supplier_name ?? "Reusable template"}</TableCell>
                    <TableCell>
                      {row.valid_from} – {row.valid_until}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmt.money(row.total_minor, row.currency_code)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </ListWorkspace>
      <NewAgreementDialog
        open={createOpen}
        busy={saveMutation.isPending}
        companyId={companyId}
        currency={currency}
        onOpenChange={setCreateOpen}
        onSave={(data) => saveMutation.mutate(data)}
      />
    </>
  );
}

function NewAgreementDialog({
  open,
  busy,
  companyId,
  currency,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  busy: boolean;
  companyId: string;
  currency: string;
  onOpenChange: (open: boolean) => void;
  onSave: (data: Parameters<typeof savePurchaseAgreement>[0]["data"]) => void;
}) {
  const suppliersQuery = useQuery({
    queryKey: ["purchase-agreement-create-suppliers", companyId],
    enabled: open,
    queryFn: () => listSuppliers({ data: { companyId } }),
  });
  const accountsQuery = useQuery({
    queryKey: ["purchase-agreement-create-accounts", companyId],
    enabled: open,
    queryFn: () => listAccounts({ data: { companyId } }),
  });
  const [title, setTitle] = useState("");
  const [type, setType] = useState<PurchaseAgreementType>("blanket");
  const [supplierId, setSupplierId] = useState("");
  const [validFrom, setValidFrom] = useState(today);
  const [validUntil, setValidUntil] = useState("");
  const [terms, setTerms] = useState("");
  const [lines, setLines] = useState<PurchaseOrderLineForm[]>([emptyOrderLine()]);
  const submit = () => {
    try {
      onSave({
        companyId,
        requestId: crypto.randomUUID(),
        title,
        agreementType: type,
        ...(type === "blanket" ? { supplierId } : {}),
        currencyCode: currency,
        validFrom,
        validUntil,
        terms,
        lines: orderLinesFromForm(lines, currency),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Check agreement fields");
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New purchase agreement</DialogTitle>
          <DialogDescription>
            Blanket orders are supplier-bound and quantity-limited. Templates can be reused with
            different suppliers. Nothing is posted until a later bill is authorised.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="agreement-title">Name</Label>
            <Input
              id="agreement-title"
              value={title}
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Agreement type</Label>
            <Select value={type} onValueChange={(value) => setType(value as PurchaseAgreementType)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* lookup-fixed-enum: Agreement types are a fixed workflow choice. */}
                <SelectItem value="blanket">Blanket order</SelectItem>
                <SelectItem value="template">Reusable template</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {type === "blanket" ? (
            <div className="space-y-2">
              <Label>Supplier</Label>
              {suppliersQuery.isError ? (
                <QueryErrorState queries={[suppliersQuery]} title="Could not load suppliers" />
              ) : (
                <ContactLookup
                  companyId={companyId}
                  createKind="supplier"
                  ariaLabel="Agreement supplier"
                  value={supplierId}
                  onChange={setSupplierId}
                  contacts={
                    (suppliersQuery.data ?? []).filter((row) => row.is_active) as Array<{
                      id: string;
                      name: string;
                    }>
                  }
                  allowClear={false}
                />
              )}
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="agreement-from">Valid from</Label>
            <Input
              id="agreement-from"
              type="date"
              value={validFrom}
              onChange={(event) => setValidFrom(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="agreement-until">Valid until</Label>
            <Input
              id="agreement-until"
              type="date"
              value={validUntil}
              onChange={(event) => setValidUntil(event.target.value)}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="agreement-terms">Commercial terms</Label>
            <Textarea
              id="agreement-terms"
              value={terms}
              maxLength={4000}
              onChange={(event) => setTerms(event.target.value)}
            />
          </div>
        </div>
        {accountsQuery.isError ? (
          <QueryErrorState queries={[accountsQuery]} title="Could not load purchase accounts" />
        ) : accountsQuery.isPending ? (
          <LoadingState />
        ) : (
          <OrderEntryLines
            lines={lines}
            onChange={setLines}
            accounts={accountsQuery.data
              .filter((row) => row.is_active && row.is_postable && !row.is_control)
              .map(({ id, code, name }) => ({ id, code, name }))}
            companyId={companyId}
            currency={currency}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy || accountsQuery.isPending || (type === "blanket" && !supplierId)}
            onClick={submit}
          >
            Save draft
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AgreementDetail({
  agreement,
  suppliers,
  canDraft,
  canActivate,
  busy,
  money,
  onBack,
  onManage,
}: {
  agreement: PurchaseAgreement;
  suppliers: Array<{ id: string; name: string }>;
  canDraft: boolean;
  canActivate: boolean;
  busy: boolean;
  money: (amount: number, currency: string) => string;
  onBack: () => void;
  onManage: (
    action: "activate" | "release" | "close" | "cancel",
    extra?: {
      requestId?: string;
      supplierId?: string;
      lines?: Array<{ lineIndex: number; quantity: number }>;
    },
  ) => void;
}) {
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(agreement.supplier_id ?? "");
  const [quantities, setQuantities] = useState<string[]>(agreement.lines.map(() => ""));
  const blanket = agreement.agreement_type === "blanket";
  const used = agreement.lines.map(
    (_, index) =>
      (agreement.releases ?? [])
        .flatMap((release) => release.lines ?? [])
        .filter((line) => line.lineIndex === index)
        .reduce((sum, line) => sum + Math.round(line.quantity * 1_000_000), 0) / 1_000_000,
  );
  const submitRelease = () => {
    const selected = quantities.flatMap((value, lineIndex) =>
      value.trim() ? [{ lineIndex, quantity: Number(value) }] : [],
    );
    onManage("release", {
      requestId: crypto.randomUUID(),
      ...(blanket ? {} : { supplierId }),
      lines: selected,
    });
    setReleaseOpen(false);
  };
  return (
    <RecordWorkspace
      title={agreement.agreement_number}
      description={agreement.title}
      breadcrumbs={[
        { label: "Purchases", to: "/purchases" },
        { label: "Agreements", to: "/purchases/agreements" },
      ]}
      meta={<StatusBadge status={agreement.status} />}
      actions={
        <>
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
          {agreement.status === "draft" && canActivate ? (
            <Button disabled={busy} onClick={() => onManage("activate")}>
              Activate
            </Button>
          ) : null}
          {agreement.status === "draft" && canDraft ? (
            <Button variant="destructive" disabled={busy} onClick={() => onManage("cancel")}>
              Cancel
            </Button>
          ) : null}
          {agreement.status === "active" && canDraft ? (
            <>
              <Button disabled={busy} onClick={() => setReleaseOpen(true)}>
                Create release PO
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => onManage("close")}>
                Close agreement
              </Button>
            </>
          ) : null}
        </>
      }
      insights={
        <div className="space-y-2">
          <h2 className="font-semibold">Terms summary</h2>
          <p className="text-sm text-muted-foreground">
            {blanket
              ? `Supplier: ${agreement.supplier_name ?? "Supplier"}`
              : "Reusable across suppliers"}
          </p>
          <p className="text-sm text-muted-foreground">
            {agreement.valid_from} – {agreement.valid_until}
          </p>
          <p className="text-sm font-medium">
            Catalog value: {money(agreement.total_minor, agreement.currency_code)}
          </p>
          <p className="text-sm text-muted-foreground">
            Draft orders released: {agreement.releases?.length ?? 0}
          </p>
        </div>
      }
    >
      <section className="rounded-xl border p-4">
        <h2 className="font-semibold">Commercial terms</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm">
          {agreement.terms || "No additional terms."}
        </p>
      </section>
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item / service</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Agreed quantity</TableHead>
              <TableHead>Released</TableHead>
              <TableHead>Remaining</TableHead>
              <TableHead className="text-right">Unit price</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {agreement.lines.map((line, index) => (
              <TableRow key={`${index}-${line.accountId}`}>
                <TableCell>{line.description}</TableCell>
                <TableCell>{line.accountId}</TableCell>
                <TableCell>{line.quantity}</TableCell>
                <TableCell>{used[index]}</TableCell>
                <TableCell>
                  {blanket ? Math.max(0, line.quantity - used[index]!) : "Flexible"}
                </TableCell>
                <TableCell className="text-right">
                  {money(line.unitPriceMinor, agreement.currency_code)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {(agreement.releases?.length ?? 0) > 0 ? (
        <section className="space-y-3">
          <h2 className="font-semibold">Release purchase orders</h2>
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Purchase order</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agreement.releases?.map((release) => (
                  <TableRow key={release.id}>
                    <TableCell>{new Date(release.created_at).toLocaleDateString()}</TableCell>
                    <TableCell>{release.supplier_name ?? "Supplier"}</TableCell>
                    <TableCell>
                      <Button variant="link" asChild>
                        <Link
                          to="/purchases/orders/$orderId"
                          params={{ orderId: release.purchase_order_id }}
                        >
                          Open draft order
                        </Link>
                      </Button>
                    </TableCell>
                    <TableCell className="text-right">
                      {money(release.total_minor, agreement.currency_code)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
      {(agreement.events?.length ?? 0) > 0 ? (
        <section className="rounded-xl border p-4">
          <h2 className="font-semibold">Activity history</h2>
          <ol className="mt-3 space-y-2">
            {agreement.events?.map((event) => (
              <li key={event.id} className="flex justify-between gap-3 border-t pt-2 text-sm">
                <span>{event.action.replaceAll("_", " ")}</span>
                <time className="text-muted-foreground">
                  {new Date(event.created_at).toLocaleString()}
                </time>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <Dialog open={releaseOpen} onOpenChange={setReleaseOpen}>
        <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create release purchase order</DialogTitle>
            <DialogDescription>
              Released orders are saved as drafts. The blanket quantity cap is checked again in the
              database.
            </DialogDescription>
          </DialogHeader>
          {!blanket ? (
            <div className="space-y-2">
              <Label>Supplier</Label>
              <ContactLookup
                companyId={companyId}
                createKind="supplier"
                ariaLabel="Release supplier"
                value={supplierId}
                onChange={setSupplierId}
                contacts={
                  suppliers.filter((supplier) => supplier.is_active) as Array<{
                    id: string;
                    name: string;
                  }>
                }
                allowClear={false}
              />
            </div>
          ) : null}
          <div className="space-y-3">
            {agreement.lines.map((line, index) => (
              <div
                key={index}
                className="grid items-center gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_12rem]"
              >
                <div>
                  <p className="font-medium">{line.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {blanket
                      ? `${Math.max(0, line.quantity - used[index]!)} remaining`
                      : "Template line"}{" "}
                    · {money(line.unitPriceMinor, agreement.currency_code)} per unit
                  </p>
                </div>
                <Input
                  type="number"
                  min="0"
                  max={blanket ? Math.max(0, line.quantity - used[index]!) : 1000000000}
                  step="0.000001"
                  aria-label={`Release quantity for ${line.description}`}
                  value={quantities[index] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) =>
                      current.map((value, lineIndex) =>
                        lineIndex === index ? event.target.value : value,
                      ),
                    )
                  }
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <Button
              disabled={
                busy || (!blanket && !supplierId) || !quantities.some((value) => Number(value) > 0)
              }
              onClick={submitRelease}
            >
              Save draft purchase order
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </RecordWorkspace>
  );
}
