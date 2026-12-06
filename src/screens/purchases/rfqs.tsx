import { useMemo, useState } from "react";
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
import { comparePurchaseRfqQuotes } from "@/lib/purchases/rfq";
import {
  emptyOrderLine,
  orderLinesFromForm,
  type PurchaseOrderLineForm,
} from "@/lib/purchases/purchase-order";
import { fromMinorUnits } from "@/lib/accounting/money";
import { parseMinorOrThrow } from "@/lib/purchases/money-input";
import { computeLineAmounts } from "@/lib/purchases/line-math";
import {
  getPurchaseRfq,
  listPurchaseRfqs,
  managePurchaseRfq,
  purchaseRfqStatuses,
  savePurchaseRfq,
  type PurchaseRfq,
  type PurchaseRfqQuote,
  type PurchaseRfqStatus,
} from "@/lib/purchases/rfqs.functions";
import { OrderEntryLines } from "@/components/orders/OrderEntryLines";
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

function isoToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function PurchaseRfqsScreen() {
  const { company, isPending } = useActiveCompany();
  if (isPending) return <LoadingState />;
  if (!company)
    return (
      <EmptyState
        title="No organisation"
        description="Select an organisation to manage supplier quotations."
      />
    );
  return <RfqsWorkspace key={company.id} companyId={company.id} currency={company.base_currency} />;
}

function RfqsWorkspace({ companyId, currency }: { companyId: string; currency: string }) {
  const { can } = useCan();
  const fmt = useFormat();
  const client = useQueryClient();
  const fetchList = useServerFn(listPurchaseRfqs);
  const fetchDetail = useServerFn(getPurchaseRfq);
  const save = useServerFn(savePurchaseRfq);
  const manage = useServerFn(managePurchaseRfq);
  const [status, setStatus] = useState<PurchaseRfqStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const listQuery = useQuery({
    queryKey: ["purchase-rfqs", companyId, status, search],
    enabled: can("purchases.view"),
    queryFn: () => fetchList({ data: { companyId, status, search } }),
  });
  const detailQuery = useQuery({
    queryKey: ["purchase-rfq", companyId, selectedId],
    enabled: Boolean(selectedId) && can("purchases.view"),
    queryFn: () => fetchDetail({ data: { companyId, id: selectedId! } }),
  });
  const suppliersQuery = useQuery({
    queryKey: ["purchase-rfq-suppliers", companyId],
    enabled: can("purchases.view"),
    queryFn: () => listSuppliers({ data: { companyId } }),
  });
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof manage>[0]["data"]) => manage({ data }),
    onSuccess: async (row) => {
      await client.invalidateQueries({ queryKey: ["purchase-rfqs", companyId] });
      await client.invalidateQueries({ queryKey: ["purchase-rfq", companyId, row.id] });
      toast.success(
        row.status === "awarded" ? "Supplier quote awarded and draft order created" : "RFQ updated",
      );
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const saveMutation = useMutation({
    mutationFn: (data: Parameters<typeof save>[0]["data"]) => save({ data }),
    onSuccess: async (row) => {
      setCreateOpen(false);
      setSelectedId(row.id);
      await client.invalidateQueries({ queryKey: ["purchase-rfqs", companyId] });
      toast.success("RFQ draft saved");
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
      return <QueryErrorState queries={[detailQuery]} title="Could not load RFQ" />;
    if (detailQuery.data)
      return (
        <RfqDetail
          rfq={detailQuery.data}
          suppliers={(suppliersQuery.data ?? []).map((supplier) => ({
            id: supplier.id,
            name: supplier.name,
            email: supplier.email,
          }))}
          canDraft={can("purchases.draft")}
          canAward={can("purchases.authorise") && can("purchases.draft")}
          busy={mutation.isPending}
          currencyFormat={(amount, code) => fmt.money(amount, code)}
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
        title="Requests for quotation"
        description="Invite suppliers, record their offers and compare comparable totals before awarding a draft purchase order."
        actions={
          can("purchases.draft") ? (
            <Button onClick={() => setCreateOpen(true)}>New RFQ</Button>
          ) : undefined
        }
        toolbar={
          <div className="flex flex-wrap gap-3">
            <Input
              aria-label="Search RFQs"
              placeholder="Search RFQ number"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="sm:max-w-sm"
            />
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as PurchaseRfqStatus | "all")}
            >
              <SelectTrigger className="w-48" aria-label="RFQ status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {/* lookup-fixed-enum: Request for quotation lifecycle statuses. */}
                {purchaseRfqStatuses.map((value) => (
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
          <QueryErrorState queries={[listQuery]} title="Could not load RFQs" />
        ) : !listQuery.data?.length ? (
          <EmptyState
            title="No RFQs"
            description={
              search || status !== "all"
                ? "Change the search or status filter."
                : "Create a request for quotation when you want to compare supplier offers."
            }
            action={
              can("purchases.draft") ? (
                <Button onClick={() => setCreateOpen(true)}>New RFQ</Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>RFQ</TableHead>
                  <TableHead>Requested</TableHead>
                  <TableHead>Quote deadline</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Scope estimate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listQuery.data.map((rfq) => (
                  <TableRow key={rfq.id}>
                    <TableCell>
                      <button
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => setSelectedId(rfq.id)}
                      >
                        {rfq.rfq_number} · {rfq.title}
                      </button>
                    </TableCell>
                    <TableCell>{rfq.requested_on}</TableCell>
                    <TableCell>{rfq.quote_deadline}</TableCell>
                    <TableCell>
                      <StatusBadge status={rfq.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmt.money(rfq.total_minor, rfq.currency_code)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </ListWorkspace>
      <NewRfqDialog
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

function NewRfqDialog({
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
  onSave: (data: Parameters<typeof savePurchaseRfq>[0]["data"]) => void;
}) {
  const accountsQuery = useQuery({
    queryKey: ["purchase-rfq-accounts", companyId],
    enabled: open,
    queryFn: () => listAccounts({ data: { companyId } }),
  });
  const [title, setTitle] = useState("");
  const [justification, setJustification] = useState("");
  const [requestedOn, setRequestedOn] = useState(isoToday);
  const [quoteDeadline, setQuoteDeadline] = useState(isoToday);
  const [requiredOn, setRequiredOn] = useState("");
  const [lines, setLines] = useState<PurchaseOrderLineForm[]>([emptyOrderLine()]);
  const submit = () => {
    try {
      onSave({
        companyId,
        requestId: crypto.randomUUID(),
        title,
        justification,
        requestedOn,
        quoteDeadline,
        ...(requiredOn ? { requiredOn } : {}),
        currencyCode: currency,
        lines: orderLinesFromForm(lines, currency),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Check the RFQ fields");
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New request for quotation</DialogTitle>
          <DialogDescription>
            Set the requested scope and deadlines. Supplier invitations and quote tracking are
            recorded separately.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="rfq-title">Title</Label>
            <Input
              id="rfq-title"
              value={title}
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rfq-date">Requested date</Label>
            <Input
              id="rfq-date"
              type="date"
              value={requestedOn}
              onChange={(event) => setRequestedOn(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rfq-deadline">Quote deadline</Label>
            <Input
              id="rfq-deadline"
              type="date"
              value={quoteDeadline}
              onChange={(event) => setQuoteDeadline(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rfq-required">Required by (optional)</Label>
            <Input
              id="rfq-required"
              type="date"
              value={requiredOn}
              onChange={(event) => setRequiredOn(event.target.value)}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="rfq-justification">Justification and requirements</Label>
            <Textarea
              id="rfq-justification"
              value={justification}
              maxLength={4000}
              onChange={(event) => setJustification(event.target.value)}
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
          <Button disabled={busy || accountsQuery.isPending} onClick={submit}>
            Save RFQ draft
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RfqDetail({
  rfq,
  suppliers,
  canDraft,
  canAward,
  busy,
  currencyFormat,
  onBack,
  onManage,
}: {
  rfq: PurchaseRfq;
  suppliers: Array<{ id: string; name: string; email: string | null }>;
  canDraft: boolean;
  canAward: boolean;
  busy: boolean;
  currencyFormat: (amount: number, currency: string) => string;
  onBack: () => void;
  onManage: (
    action: "open" | "respond" | "decline" | "award" | "cancel",
    extra?: {
      supplierIds?: string[];
      quoteId?: string;
      quoteVersion?: number;
      lines?: Array<{ unitPriceMinor: number; discountMinor?: number; taxRateBps?: number }>;
      supplierReference?: string;
      deliveryDate?: string | null;
      validUntil?: string | null;
      note?: string;
    },
  ) => void;
}) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [quote, setQuote] = useState<PurchaseRfqQuote | null>(null);
  const [quoteForm, setQuoteForm] = useState({
    prices: [] as string[],
    supplierReference: "",
    deliveryDate: "",
    validUntil: "",
    note: "",
  });
  const [supplierIds, setSupplierIds] = useState<string[]>([]);
  const compared = useMemo(() => {
    try {
      return comparePurchaseRfqQuotes({
        currencyCode: rfq.currency_code,
        requestedLines: rfq.lines,
        asOf: isoToday(),
        quotes: (rfq.quotes ?? []).map((item) => ({
          id: item.id,
          supplierId: item.contact_id,
          supplierName: item.supplier_name,
          currencyCode: item.currency_code,
          status: item.status,
          deliveryDate: item.delivery_date,
          validUntil: item.valid_until,
          lines: item.lines,
        })),
      });
    } catch {
      return [];
    }
  }, [rfq]);
  const openQuoteEditor = (item: PurchaseRfqQuote) => {
    setQuote(item);
    setQuoteForm({
      prices: rfq.lines.map((_, index) => {
        const amount = item.lines[index]?.unitPriceMinor;
        return amount === undefined ? "" : fromMinorUnits(amount, rfq.currency_code);
      }),
      supplierReference: item.supplier_reference ?? "",
      deliveryDate: item.delivery_date ?? "",
      validUntil: item.valid_until ?? "",
      note: item.supplier_note,
    });
  };
  const submitQuote = () => {
    if (!quote) return;
    try {
      const lines = quoteForm.prices.map((value, index) => ({
        unitPriceMinor: Number(
          parseMinorOrThrow(value, rfq.currency_code, `Line ${index + 1} price`),
        ),
      }));
      onManage("respond", {
        quoteId: quote.id,
        quoteVersion: quote.version,
        lines,
        deliveryDate: quoteForm.deliveryDate || null,
        validUntil: quoteForm.validUntil || null,
        supplierReference: quoteForm.supplierReference,
        note: quoteForm.note,
      });
      setQuote(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Check the quote values");
    }
  };
  return (
    <RecordWorkspace
      title={rfq.rfq_number}
      description={rfq.title}
      breadcrumbs={[
        { label: "Purchases", to: "/purchases" },
        { label: "RFQs", to: "/purchases/rfqs" },
      ]}
      meta={<StatusBadge status={rfq.status} />}
      actions={
        <>
          <Button variant="outline" onClick={onBack}>
            Back to RFQs
          </Button>
          {rfq.status === "draft" && canDraft ? (
            <Button onClick={() => setInviteOpen(true)}>Invite suppliers</Button>
          ) : null}
          {["draft", "open"].includes(rfq.status) && canDraft ? (
            <Button variant="destructive" disabled={busy} onClick={() => onManage("cancel")}>
              Cancel RFQ
            </Button>
          ) : null}
        </>
      }
      insights={
        <div className="space-y-2">
          <h2 className="font-semibold">Request summary</h2>
          <p className="text-sm text-muted-foreground">Requested {rfq.requested_on}</p>
          <p className="text-sm text-muted-foreground">Quotes due {rfq.quote_deadline}</p>
          <p className="text-sm font-medium">
            Scope estimate: {currencyFormat(rfq.total_minor, rfq.currency_code)}
          </p>
          {rfq.purchase_order_id ? (
            <Button variant="link" asChild>
              <Link to="/purchases/orders/$orderId" params={{ orderId: rfq.purchase_order_id }}>
                Open awarded draft PO
              </Link>
            </Button>
          ) : null}
        </div>
      }
    >
      <section className="rounded-xl border p-4">
        <h2 className="font-semibold">Scope and justification</h2>
        <p className="mt-2 text-sm whitespace-pre-wrap">
          {rfq.justification || "No justification added."}
        </p>
      </section>
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Line</TableHead>
              <TableHead>Quantity</TableHead>
              <TableHead>Target account</TableHead>
              <TableHead className="text-right">Scope estimate</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rfq.lines.map((line, index) => {
              const amount = computeLineAmounts({
                quantity: line.quantity,
                unit_price_minor: line.unitPriceMinor,
                discount_minor: line.discountMinor ?? 0,
                tax_rate_bps: line.taxRateBps ?? 0,
              });
              return (
                <TableRow key={`${index}-${line.accountId}`}>
                  <TableCell>{line.description}</TableCell>
                  <TableCell>{line.quantity}</TableCell>
                  <TableCell>{line.accountId}</TableCell>
                  <TableCell className="text-right">
                    {currencyFormat(Number(amount.gross_minor), rfq.currency_code)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {rfq.status === "open" && !rfq.quotes?.length ? (
        <EmptyState
          title="No supplier invitations"
          description="Invite active suppliers to record and compare their offers."
        />
      ) : null}
      {(rfq.quotes?.length ?? 0) > 0 ? (
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Supplier quotations</h2>
            <p className="text-sm text-muted-foreground">
              Lowest comparable total is a guide. Awarding always requires an explicit decision.
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Delivery</TableHead>
                  <TableHead>Valid until</TableHead>
                  <TableHead className="text-right">Quoted total</TableHead>
                  <TableHead className="text-right">Difference</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(rfq.quotes ?? []).map((item) => {
                  const comparison = compared.find((row) => row.id === item.id);
                  const expired = Boolean(item.valid_until && item.valid_until < isoToday());
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.supplier_name}</TableCell>
                      <TableCell>
                        <StatusBadge
                          status={item.status === "quoted" && expired ? "expired" : item.status}
                        />
                      </TableCell>
                      <TableCell>{item.delivery_date ?? "—"}</TableCell>
                      <TableCell>{item.valid_until ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.status === "quoted"
                          ? currencyFormat(item.total_minor, item.currency_code)
                          : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {comparison
                          ? currencyFormat(
                              Number(comparison.deltaFromLowestMinor),
                              item.currency_code,
                            )
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-2">
                          {canDraft && ["awaiting_response", "quoted"].includes(item.status) ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => openQuoteEditor(item)}
                            >
                              {item.status === "quoted" ? "Update quote" : "Record quote"}
                            </Button>
                          ) : null}
                          {canDraft && item.status === "awaiting_response" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => onManage("decline", { quoteId: item.id })}
                            >
                              Mark declined
                            </Button>
                          ) : null}
                          {canAward &&
                          rfq.status === "open" &&
                          item.status === "quoted" &&
                          !expired ? (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => onManage("award", { quoteId: item.id })}
                            >
                              Award and create PO
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Supplier invitations are tracked here. Email dispatch is not configured in this workflow;
        send the request using your email program.
      </p>
      {(rfq.events?.length ?? 0) > 0 ? (
        <section className="rounded-xl border p-4">
          <h2 className="font-semibold">Activity history</h2>
          <ol className="mt-3 space-y-2">
            {rfq.events?.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm"
              >
                <span>{event.action.replaceAll("_", " ")}</span>
                <time className="text-muted-foreground" dateTime={event.created_at}>
                  {new Date(event.created_at).toLocaleString()}
                </time>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Invite suppliers</DialogTitle>
            <DialogDescription>
              Select active suppliers. This records the invitation tracker; it does not send email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {suppliers.map((supplier) => (
              <label key={supplier.id} className="flex items-start gap-3 rounded-md border p-3">
                <input
                  type="checkbox"
                  checked={supplierIds.includes(supplier.id)}
                  onChange={(event) =>
                    setSupplierIds((current) =>
                      event.target.checked
                        ? [...current, supplier.id]
                        : current.filter((id) => id !== supplier.id),
                    )
                  }
                />
                <span>
                  <span className="block font-medium">{supplier.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {supplier.email || "No email on file"}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end">
            <Button
              disabled={busy || !supplierIds.length}
              onClick={() => {
                onManage("open", { supplierIds });
                setInviteOpen(false);
              }}
            >
              Open for quotes
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(quote)}
        onOpenChange={(open) => {
          if (!open) setQuote(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record supplier quotation</DialogTitle>
            <DialogDescription>
              The requested quantities and accounting scope are fixed. Enter the supplier's prices
              and dates.
            </DialogDescription>
          </DialogHeader>
          {quote ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {rfq.lines.map((line, index) => (
                  <div key={index} className="space-y-2">
                    <Label htmlFor={`rfq-quote-price-${index}`}>
                      {line.description} · {line.quantity} units
                    </Label>
                    <Input
                      id={`rfq-quote-price-${index}`}
                      value={quoteForm.prices[index] ?? ""}
                      onChange={(event) =>
                        setQuoteForm((current) => ({
                          ...current,
                          prices: current.prices.map((price, lineIndex) =>
                            lineIndex === index ? event.target.value : price,
                          ),
                        }))
                      }
                      inputMode="decimal"
                    />
                  </div>
                ))}
                <div className="space-y-2">
                  <Label htmlFor="rfq-quote-reference">Supplier reference</Label>
                  <Input
                    id="rfq-quote-reference"
                    value={quoteForm.supplierReference}
                    onChange={(event) =>
                      setQuoteForm((current) => ({
                        ...current,
                        supplierReference: event.target.value,
                      }))
                    }
                    maxLength={200}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rfq-quote-delivery">Proposed delivery date</Label>
                  <Input
                    id="rfq-quote-delivery"
                    type="date"
                    value={quoteForm.deliveryDate}
                    onChange={(event) =>
                      setQuoteForm((current) => ({ ...current, deliveryDate: event.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rfq-quote-valid">Offer valid until</Label>
                  <Input
                    id="rfq-quote-valid"
                    type="date"
                    value={quoteForm.validUntil}
                    onChange={(event) =>
                      setQuoteForm((current) => ({ ...current, validUntil: event.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="rfq-quote-note">Supplier note</Label>
                  <Textarea
                    id="rfq-quote-note"
                    value={quoteForm.note}
                    onChange={(event) =>
                      setQuoteForm((current) => ({ ...current, note: event.target.value }))
                    }
                    maxLength={4000}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button disabled={busy} onClick={submitQuote}>
                  Save quotation
                </Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </RecordWorkspace>
  );
}
