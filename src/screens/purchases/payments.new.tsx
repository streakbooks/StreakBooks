import { QueryErrorState } from "@/components/common/QueryErrorState";
import { RecordLookupSelect } from "@/components/lookup/RecordLookupSelect";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  createAndPostPayment,
  listBills,
  listPaymentAccounts,
  listSuppliers,
} from "@/lib/purchases/purchases.functions";
import { fromMinorUnits } from "@/lib/accounting/money";
import { minorOrZero, parseMinorOrThrow, tryParseMinor } from "@/lib/purchases/money-input";
import { useCan, useCanDo } from "@/hooks/use-can";
import { SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { LoadingState, EmptyState } from "@/components/common/states";
import { TotalsSummary } from "@/components/common/TotalsSummary";
import { TransactionWorkspace } from "@/components/workspace/TransactionWorkspace";
import { useTransactionNavigationGuard } from "@/components/workspace/use-transaction-navigation-guard";
import { FormControlShell, FormGrid } from "@/components/common/form-layout";
import { StatusBadge } from "@/components/common/StatusBadge";
import { EntityCombobox } from "@/components/common/EntityCombobox";
import { AccountLookup } from "@/components/lookup";
import { ContactCreateForm } from "@/components/lookup/create-forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function NewPayment() {
  const { company } = useActiveCompany();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fetchSuppliers = useServerFn(listSuppliers);
  const fetchBills = useServerFn(listBills);
  const fetchAccounts = useServerFn(listPaymentAccounts);
  const canPay = useCanDo("purchases.payment");
  const { can } = useCan();
  const postPayment = useServerFn(createAndPostPayment);

  const companyId = company?.id;
  const baseCurrency = company?.base_currency ?? "GBP";
  const today = new Date().toISOString().slice(0, 10);

  const [contactId, setContactId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [paymentDate, setPaymentDate] = useState(today);
  const [amount, setAmount] = useState("0.00");
  const [reference, setReference] = useState("");
  const [fxRate, setFxRate] = useState("");
  const [idempotencyKey] = useState(() => `pay-${crypto.randomUUID()}`);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [currencyOverride, setCurrencyOverride] = useState("");
  const [billLimit, setBillLimit] = useState(50);
  const currentFormSnapshot = JSON.stringify({
    contactId,
    bankAccountId,
    paymentDate,
    amount,
    reference,
    fxRate,
    alloc,
    currencyOverride,
  });
  const initialFormSnapshot = useRef(currentFormSnapshot);

  const suppliersQ = useQuery({
    queryKey: ["suppliers", companyId, "all"],
    enabled: Boolean(companyId),
    queryFn: () => fetchSuppliers({ data: { companyId: companyId!, includeInactive: true } }),
  });
  const supplier = (
    (suppliersQ.data ?? []) as Array<{
      id: string;
      name: string;
      default_currency: string | null;
    }>
  ).find((s) => s.id === contactId);
  // The payment currency defaults to the supplier's currency; it can be changed.
  const currency = (currencyOverride || supplier?.default_currency || baseCurrency).toUpperCase();

  // Open bills for this supplier + currency come from the server, oldest due date first (P-04).
  const billsQ = useQuery({
    queryKey: ["bills-open", companyId, contactId, currency, billLimit],
    enabled: Boolean(companyId && contactId),
    queryFn: () =>
      fetchBills({
        data: {
          companyId: companyId!,
          contactId,
          tab: "to_pay",
          currencyCode: currency,
          sortBy: "due_date",
          sortDir: "asc",
          limit: billLimit,
        },
      }),
  });
  const accountsQ = useQuery({
    queryKey: ["payment-accounts", companyId],
    enabled: Boolean(companyId),
    queryFn: () => fetchAccounts({ data: { companyId: companyId! } }),
  });

  const openBills = useMemo(() => {
    const rows = ((billsQ.data as { rows?: unknown[] } | undefined)?.rows ?? []) as Array<{
      id: string;
      status: string;
      total_minor: number;
      amount_paid_minor: number;
      amount_credited_minor: number;
      supplier_invoice_number: string | null;
      bill_number: string | null;
      bill_date: string;
      due_date: string;
    }>;
    return rows.filter((b) => b.total_minor - b.amount_paid_minor - b.amount_credited_minor > 0);
  }, [billsQ.data]);
  const totalOpenBills = (billsQ.data as { totalCount?: number } | undefined)?.totalCount ?? 0;

  const supplierOptions = useMemo(
    () =>
      ((suppliersQ.data ?? []) as Array<{ id: string; name: string }>).map((s) => ({
        value: s.id,
        label: s.name,
      })),
    [suppliersQ.data],
  );
  // Parsing never throws while typing (P-03); invalid text is flagged and blocks submit.
  const parsedAmount = tryParseMinor(amount || "0", currency);
  const amountInvalid = parsedAmount === null;
  const amountMinor = Number(parsedAmount ?? 0n);
  const allocInvalid = openBills.some(
    (b) => alloc[b.id] !== undefined && tryParseMinor(alloc[b.id] || "0", currency) === null,
  );
  const allocatedSum = openBills.reduce(
    (s, b) => s + Number(minorOrZero(alloc[b.id] || "0", currency)),
    0,
  );
  const remaining = amountMinor - allocatedSum;

  const autoAllocate = () => {
    if (amountInvalid || !(amountMinor > 0)) return;
    let left = amountMinor;
    const next: Record<string, string> = {};
    for (const b of openBills) {
      if (!(left > 0)) break;
      const outstanding = b.total_minor - b.amount_paid_minor - b.amount_credited_minor;
      const take = Math.min(left, outstanding);
      if (take > 0) {
        next[b.id] = fromMinorUnits(take, currency);
        left -= take;
      }
    }
    setAlloc(next);
  };

  const mutation = useMutation({
    mutationFn: () => {
      const amountMinor = Number(parseMinorOrThrow(amount || "0", currency, "Payment amount"));
      if (amountMinor <= 0) throw new Error("Enter a payment amount greater than zero");
      const allocations = openBills
        .filter((b) => alloc[b.id] !== undefined)
        .map((b) => ({
          billId: b.id,
          amountMinor: Number(parseMinorOrThrow(alloc[b.id] || "0", currency, "Allocation")),
        }))
        .filter((a) => a.amountMinor > 0);
      return postPayment({
        data: {
          companyId: companyId!,
          contactId,
          paymentDate,
          bankAccountId,
          currencyCode: currency,
          amountMinor,
          reference,
          fxRateToBase: currency !== baseCurrency && Number(fxRate) > 0 ? Number(fxRate) : null,
          idempotencyKey,
          allocations,
        },
      });
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["payments", companyId] });
      await queryClient.invalidateQueries({ queryKey: ["bills", companyId] });
      toast.success(
        result.unallocatedMinor > 0
          ? `Payment posted (${fromMinorUnits(BigInt(result.unallocatedMinor), currency)} unallocated)`
          : "Payment posted and allocated",
      );
      navigationGuard.bypassNextNavigation();
      navigate({ to: "/purchases/payments" });
    },
    onError: (e) => toast.error(friendlyAuthError(e)),
  });

  const navigationGuard = useTransactionNavigationGuard({
    dirty: initialFormSnapshot.current !== currentFormSnapshot,
    title: "Leave this payment?",
    description:
      "Your payment has unsaved changes. Posting a payment updates the ledger and bill balances, so you can stay and edit or discard the form before leaving.",
    saving: mutation.isPending,
  });

  const requiredQueries = [suppliersQ, billsQ, accountsQ];
  if (requiredQueries.some((query) => query.isError))
    return <QueryErrorState queries={requiredQueries} title="Could not load payment options" />;

  if (!companyId) return <EmptyState title="No organisation" description="Select a company." />;
  if (suppliersQ.isPending || accountsQ.isPending) return <LoadingState />;

  return (
    <TransactionWorkspace
      fullScreen
      title="New supplier payment"
      description="Posts DR Accounts Payable / CR bank, then updates bill outstanding balances."
      breadcrumbs={[
        { label: "Purchases", to: "/purchases" },
        { label: "Payments", to: "/purchases/payments" },
        { label: "New" },
      ]}
      meta={<StatusBadge status="draft" />}
      actions={
        <Button variant="outline" size="sm" asChild>
          <Link to="/purchases/payments">Back</Link>
        </Button>
      }
      details={
        <FormGrid columns={4}>
          <FormControlShell width="contact">
            <Label>Supplier</Label>
            <EntityCombobox
              options={supplierOptions}
              value={contactId}
              onChange={(id) => {
                setContactId(id);
                setAlloc({});
                setCurrencyOverride("");
                setBillLimit(50);
              }}
              placeholder="Search suppliers"
              allowClear={false}
              companyId={companyId}
              canAddNew={can("contacts.manage")}
              createTitle="New supplier"
              renderCreate={
                can("contacts.manage")
                  ? (ctx) => <ContactCreateForm companyId={companyId} kind="supplier" ctx={ctx} />
                  : undefined
              }
            />
          </FormControlShell>
          <FormControlShell width="date">
            <Label>Date</Label>
            <Input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
            />
          </FormControlShell>
          <FormControlShell width="money">
            <Label>Amount ({currency})</Label>
            <Input
              value={amount}
              inputMode="decimal"
              aria-invalid={amountInvalid}
              onChange={(e) => setAmount(e.target.value)}
            />
            {amountInvalid ? (
              <p className="text-xs text-destructive">Enter a number, e.g. 1,250.00</p>
            ) : null}
          </FormControlShell>
          <FormControlShell width="currency">
            <Label>Currency</Label>
            <RecordLookupSelect
              value={currency}
              onValueChange={(v) => {
                setCurrencyOverride(v);
                setAlloc({});
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[
                  ...new Set(
                    [supplier?.default_currency, baseCurrency, currency]
                      .filter((c): c is string => Boolean(c))
                      .map((c) => c.toUpperCase()),
                  ),
                ].map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </RecordLookupSelect>
            <p className="text-xs text-muted-foreground">
              A payment can only be allocated to bills in its own currency.
            </p>
          </FormControlShell>
          {currency !== baseCurrency ? (
            <FormControlShell width="money">
              <Label>
                Exchange rate ({currency} → {baseCurrency}), optional
              </Label>
              <Input
                value={fxRate}
                inputMode="decimal"
                placeholder="Leave blank to use the bill's rate"
                onChange={(e) => setFxRate(e.target.value)}
              />
            </FormControlShell>
          ) : null}
          <FormControlShell width="contact">
            <Label>Bank / cash account</Label>
            <AccountLookup
              ariaLabel="Bank / cash account"
              accounts={(accountsQ.data ?? []) as Array<{ id: string; code: string; name: string }>}
              value={bankAccountId}
              onChange={setBankAccountId}
              companyId={companyId}
              purpose="posting"
              createKind="bank"
              placeholder="Paid from (bank or cash account)"
              allowClear={false}
            />
          </FormControlShell>
          <FormControlShell>
            <Label>Reference</Label>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </FormControlShell>
        </FormGrid>
      }
      lines={
        contactId ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>Allocate to bills ({currency})</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={autoAllocate}
                disabled={amountInvalid || !(amountMinor > 0) || openBills.length === 0}
              >
                Allocate oldest first
              </Button>
            </div>
            {billsQ.isPending ? (
              <LoadingState rows={2} />
            ) : openBills.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open {currency} bills for this supplier — payment can post fully unallocated.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <span className="sr-only">Select</span>
                    </TableHead>
                    <TableHead>Bill</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="w-40 text-right">Apply</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {openBills.map((b) => {
                    const outstanding =
                      b.total_minor - b.amount_paid_minor - b.amount_credited_minor;
                    const checked = alloc[b.id] !== undefined;
                    const applyMinor = checked
                      ? Number(tryParseMinor(alloc[b.id] || "0", currency) ?? Number.NaN)
                      : 0;
                    const bad = checked && (Number.isNaN(applyMinor) || applyMinor > outstanding);
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="align-middle">
                          <Checkbox
                            checked={checked}
                            aria-label={`Allocate to ${b.supplier_invoice_number ?? b.bill_number ?? "bill"}`}
                            onCheckedChange={(v) => {
                              setAlloc((prev) => {
                                const next = { ...prev };
                                if (!v) {
                                  delete next[b.id];
                                  return next;
                                }
                                const already = Object.entries(prev).reduce(
                                  (s, [id, amt]) =>
                                    id === b.id ? s : s + Number(minorOrZero(amt || "0", currency)),
                                  0,
                                );
                                const room = Math.max(0, amountMinor - already);
                                next[b.id] = fromMinorUnits(Math.min(outstanding, room), currency);
                                return next;
                              });
                            }}
                          />
                        </TableCell>
                        <TableCell>
                          {b.supplier_invoice_number ?? b.bill_number ?? b.id.slice(0, 8)}
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {b.bill_date}
                          </span>
                        </TableCell>
                        <TableCell>{b.due_date}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fromMinorUnits(outstanding, currency)}
                        </TableCell>
                        <TableCell className="text-right">
                          {checked ? (
                            <Input
                              className={`text-right ${bad ? "border-destructive" : ""}`}
                              value={alloc[b.id] ?? ""}
                              inputMode="decimal"
                              aria-label={`Apply to ${b.supplier_invoice_number ?? b.bill_number ?? "bill"}`}
                              onChange={(e) =>
                                setAlloc((prev) => ({ ...prev, [b.id]: e.target.value }))
                              }
                            />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            {totalOpenBills > openBills.length ? (
              <Button variant="outline" size="sm" onClick={() => setBillLimit((n) => n + 50)}>
                Show more bills ({openBills.length} of {totalOpenBills})
              </Button>
            ) : null}
          </div>
        ) : null
      }
      totals={
        contactId ? (
          <TotalsSummary
            aria-label="Payment allocation totals"
            lines={[
              {
                id: "amount",
                label: "Amount",
                value: amountInvalid ? "—" : fromMinorUnits(amountMinor, currency),
              },
              {
                id: "allocated",
                label: "Allocated",
                value: fromMinorUnits(allocatedSum, currency),
                emphasis: "muted",
              },
              {
                id: "remaining",
                label: "Remaining",
                value: amountInvalid ? "—" : fromMinorUnits(remaining, currency),
                emphasis: "total",
              },
            ]}
          />
        ) : null
      }
      stickyActions={
        <div className="flex flex-wrap items-center gap-3">
          {!canPay ? (
            <p className="text-sm text-muted-foreground">
              You do not have permission to record supplier payments.
            </p>
          ) : null}
          <Button
            size="sm"
            disabled={
              mutation.isPending ||
              !canPay ||
              !contactId ||
              !bankAccountId ||
              remaining < 0 ||
              amountInvalid ||
              allocInvalid
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Post payment
          </Button>
        </div>
      }
      children={navigationGuard.dialog}
    />
  );
}
