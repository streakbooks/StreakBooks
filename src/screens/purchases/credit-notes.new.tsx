import { QueryErrorState } from "@/components/common/QueryErrorState";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useActiveCompany } from "@/hooks/use-active-company";
import { listAccounts } from "@/lib/accounting/accounting.functions";
import {
  getBill,
  listBills,
  listSuppliers,
  saveAndAuthoriseCreditNote,
} from "@/lib/purchases/purchases.functions";
import { parseMinorOrThrow, tryParseMinor } from "@/lib/purchases/money-input";
import {
  billAcceptsCredit,
  billOutstandingMinor,
  linesFromBill,
  suggestedAllocationMinor,
  type BillForCredit,
  type CreditFormLine,
} from "@/lib/purchases/credit-lines";
import { DEFAULT_CURRENCY_DECIMALS, fromMinorUnits } from "@/lib/accounting/money";
import { useCan } from "@/hooks/use-can";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { LoadingState, EmptyState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TransactionWorkspace } from "@/components/workspace/TransactionWorkspace";
import { useTransactionNavigationGuard } from "@/components/workspace/use-transaction-navigation-guard";
import { FormControlShell, FormGrid } from "@/components/common/form-layout";
import { TotalsSummary } from "@/components/common/TotalsSummary";
import { EditableLineItemGrid } from "@/components/common/EditableLineItemGrid";
import { AccountLookup, ContactLookup, LookupSelect } from "@/components/lookup";
import { AccountCreateForm, ContactCreateForm } from "@/components/lookup/create-forms";
import {
  DocumentRecordPanel,
  type DocumentRecordHandle,
} from "@/components/documents/DocumentRecordPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import { createEmptyDocumentLines } from "@/lib/ui/document-line-defaults";
import { interpretLineGridKey } from "@/lib/ui/line-grid-keyboard";
import { parseNumericGridClipboard } from "@/lib/ui/numeric-grid-clipboard";
import { Trash2 } from "lucide-react";

let lineKeySeed = 0;
const newKey = () => `l${++lineKeySeed}`;
const blankLine = (): CreditFormLine => ({
  key: newKey(),
  description: "",
  accountId: "",
  net: "0.00",
  tax: "0.00",
});

export function NewCreditNote({ initialBillId }: { initialBillId?: string | undefined } = {}) {
  const { company } = useActiveCompany();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fetchSuppliers = useServerFn(listSuppliers);
  const fetchAccounts = useServerFn(listAccounts);
  const fetchBills = useServerFn(listBills);
  const fetchBill = useServerFn(getBill);
  const save = useServerFn(saveAndAuthoriseCreditNote);
  const { can } = useCan();
  const companyId = company?.id;
  const baseCurrency = company?.base_currency ?? "GBP";
  const today = new Date().toISOString().slice(0, 10);

  const [contactId, setContactId] = useState("");
  const [creditDate, setCreditDate] = useState(today);
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<CreditFormLine[]>(() => createEmptyDocumentLines(blankLine));
  const [billId, setBillId] = useState(initialBillId ?? "");
  const [fxRate, setFxRate] = useState("");
  const [billCurrency, setBillCurrency] = useState<string | null>(null);
  /** Kept after a failed authorise so Save & authorise updates THIS draft, never a second number. */
  const [savedCreditNoteId, setSavedCreditNoteId] = useState<string | null>(null);
  const [formHydrated, setFormHydrated] = useState(!initialBillId);
  const baselineSnapshot = useRef<string | null>(null);
  const saveAndLeavePending = useRef(false);
  const snapshot = () => JSON.stringify({ contactId, creditDate, memo, lines, billId, fxRate });
  useEffect(() => {
    if (formHydrated) baselineSnapshot.current = snapshot();
    // Set the baseline once after the optional source bill has been applied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formHydrated]);

  const suppliersQ = useQuery({
    queryKey: ["suppliers", companyId],
    enabled: Boolean(companyId),
    queryFn: () => fetchSuppliers({ data: { companyId: companyId! } }),
  });
  const accountsQ = useQuery({
    queryKey: ["accounts", companyId],
    enabled: Boolean(companyId),
    queryFn: () => fetchAccounts({ data: { companyId: companyId! } }),
  });
  const billsQ = useQuery({
    queryKey: ["credit-note-bills", companyId, contactId],
    enabled: Boolean(companyId && contactId),
    queryFn: () => fetchBills({ data: { companyId: companyId!, contactId, limit: 100 } }),
  });
  const openBills = (billsQ.data?.rows ?? []).filter(
    (b) => billAcceptsCredit(b.status) && b.balance_due_minor > 0,
  );

  // Arriving from a bill (?billId=) fills the supplier and lines once.
  const prefillQ = useQuery({
    queryKey: ["credit-note-prefill", companyId, initialBillId],
    enabled: Boolean(companyId && initialBillId),
    queryFn: () => fetchBill({ data: { companyId: companyId!, billId: initialBillId! } }),
  });

  const supplierCurrency = (
    (suppliersQ.data ?? []) as Array<{ id: string; default_currency: string | null }>
  ).find((x) => x.id === contactId)?.default_currency;
  const currency = (billCurrency || supplierCurrency || baseCurrency).toUpperCase();
  const foreign = currency !== baseCurrency.toUpperCase();

  const billToCredit = (b: NonNullable<typeof prefillBill>): BillForCredit => ({
    id: b.id,
    status: b.status,
    currency_code: b.currency_code,
    fx_rate_to_base: b.fx_rate_to_base,
    total_minor: b.total_minor,
    amount_paid_minor: b.amount_paid_minor,
    amount_credited_minor: b.amount_credited_minor,
    lines: (b.purchase_bill_lines ?? []).map((l) => ({
      description: l.description,
      account_id: l.account_id ?? null,
      net_minor: l.net_minor,
      tax_minor: l.tax_minor,
    })),
  });

  const applyBill = (bill: BillForCredit & { contact_id?: string }) => {
    setBillId(bill.id);
    setBillCurrency(bill.currency_code);
    setFxRate(
      bill.fx_rate_to_base && bill.fx_rate_to_base !== 1 ? String(bill.fx_rate_to_base) : "",
    );
    const d = DEFAULT_CURRENCY_DECIMALS[(bill.currency_code ?? baseCurrency).toUpperCase()] ?? 2;
    const copied = linesFromBill(bill, d, newKey);
    if (copied.length) setLines(copied);
  };

  const prefillBill = prefillQ.data;
  const prefilled = useRef(false);
  const recordRef = useRef<DocumentRecordHandle>(null);
  useEffect(() => {
    if (!prefillQ.isSuccess || !prefillBill || prefilled.current) return;
    prefilled.current = true;
    setContactId(prefillBill.contact_id);
    applyBill(billToCredit(prefillBill));
    setFormHydrated(true);
    // applyBill only sets state; it is intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillQ.isSuccess, prefillBill]);

  const chooseBill = async (id: string) => {
    if (id === "__none__") {
      setBillId("");
      setBillCurrency(null);
      return;
    }
    try {
      const b = await fetchBill({ data: { companyId: companyId!, billId: id } });
      applyBill(billToCredit(b));
    } catch (e) {
      toast.error(friendlyAuthError(e));
    }
  };

  const accounts = (
    (accountsQ.data ?? []) as Array<{
      id: string;
      code: string;
      name: string;
      is_postable: boolean;
      is_active: boolean;
    }>
  ).filter((a) => a.is_active && a.is_postable);

  const update = (key: string, patch: Partial<CreditFormLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const CN_GRID_COLS = 3; // description, net, tax

  const onCreditLineKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    rowIndex: number,
    colIndex: number,
  ) => {
    if (mutation.isPending) return;
    if (
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.defaultPrevented
    )
      return;
    if (event.repeat && event.key === "Enter") {
      event.preventDefault();
      return;
    }
    const gridElement = event.currentTarget.closest('[data-slot="editable-line-item-grid"]');
    if (!gridElement) return;
    const action = interpretLineGridKey(event.key, {
      shiftKey: event.shiftKey,
      atLastRow: rowIndex === lines.length - 1,
      atLastCol: colIndex === CN_GRID_COLS - 1,
    });
    if (action.type === "none") return;
    if (action.type === "add-row") {
      event.preventDefault();
      setLines((ls) => [...ls, blankLine()]);
      requestAnimationFrame(() => {
        gridElement
          .querySelector<HTMLElement>(`[data-cn-cell="${rowIndex + 1}-${colIndex}"]`)
          ?.focus();
      });
      return;
    }
    if (
      action.type === "move" &&
      (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      const nextRow = Math.max(0, Math.min(lines.length - 1, rowIndex + action.rowDelta));
      gridElement.querySelector<HTMLElement>(`[data-cn-cell="${nextRow}-${colIndex}"]`)?.focus();
    }
  };

  const onCreditMoneyPaste = (
    event: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    field: "net" | "tax",
  ) => {
    if (mutation.isPending) return;
    let grid: string[][] | null;
    try {
      grid = parseNumericGridClipboard(event.clipboardData.getData("text"));
    } catch (error) {
      event.preventDefault();
      toast.error(friendlyAuthError(error));
      return;
    }
    if (!grid) return;
    event.preventDefault();
    if (
      rowIndex + grid.length > Math.max(lines.length, 200) ||
      grid.some((row) => row.length > (field === "net" ? 2 : 1))
    ) {
      toast.error("Pasted data exceeds the available credit-note rows or numeric columns.");
      return;
    }
    const pastedRows = grid;
    setLines((current) => {
      const next = current.map((line) => ({ ...line }));
      for (let r = 0; r < pastedRows.length; r++) {
        const targetRow = rowIndex + r;
        while (next.length <= targetRow) next.push(blankLine());
        const cells = pastedRows[r] ?? [];
        const row = next[targetRow]!;
        if (field === "net") {
          next[targetRow] = {
            ...row,
            net: cells[0] ?? row.net,
            tax: cells[1] ?? row.tax,
          };
        } else {
          next[targetRow] = {
            ...row,
            tax: cells[0] ?? row.tax,
          };
        }
      }
      return next;
    });
  };

  const parsed = lines.map((l) => ({
    net: tryParseMinor(l.net || "0", currency),
    tax: tryParseMinor(l.tax || "0", currency),
  }));
  const anyInvalid = parsed.some((p) => p.net === null || p.tax === null);
  const netMinorTotal = parsed.reduce((sum, p) => sum + Number(p.net ?? 0n), 0);
  const taxMinorTotal = parsed.reduce((sum, p) => sum + Number(p.tax ?? 0n), 0);
  const totalMinor = netMinorTotal + taxMinorTotal;
  const incomplete = lines.some((l) => !l.description.trim() || !l.accountId);
  const fxInvalid = foreign && fxRate.trim() !== "" && !(Number(fxRate) > 0);

  const chosenBill = openBills.find((b) => b.id === billId);
  const allocateMinor = chosenBill
    ? suggestedAllocationMinor(totalMinor, {
        id: chosenBill.id,
        status: chosenBill.status,
        currency_code: chosenBill.currency_code,
        fx_rate_to_base: chosenBill.fx_rate_to_base,
        total_minor: chosenBill.total_minor,
        amount_paid_minor: chosenBill.amount_paid_minor,
        amount_credited_minor: chosenBill.amount_credited_minor,
        lines: [],
      })
    : 0;

  const mutation = useMutation({
    mutationFn: (authorise: boolean) =>
      save({
        data: {
          companyId: companyId!,
          ...(savedCreditNoteId ? { creditNoteId: savedCreditNoteId } : {}),
          contactId,
          creditDate,
          currencyCode: currency,
          ...(memo.trim() ? { memo } : {}),
          authorise,
          ...(foreign && fxRate.trim() ? { fxRateToBase: Number(fxRate) } : {}),
          ...(authorise && chosenBill && allocateMinor > 0
            ? { allocations: [{ billId: chosenBill.id, amountMinor: allocateMinor }] }
            : {}),
          lines: lines.map((l) => ({
            description: l.description,
            accountId: l.accountId,
            netMinor: Number(parseMinorOrThrow(l.net || "0", currency, "Net amount")),
            taxMinor: Number(parseMinorOrThrow(l.tax || "0", currency, "Tax")),
          })),
        },
      }),
    onSuccess: async (r) => {
      setSavedCreditNoteId(r.id);
      try {
        await recordRef.current?.flush(r.id);
      } catch (e) {
        toast.error(`Saved, but notes or files could not be stored: ${friendlyAuthError(e)}`);
      }
      await queryClient.invalidateQueries({ queryKey: ["credits", companyId] });
      await queryClient.invalidateQueries({ queryKey: ["bills", companyId] });
      if (saveAndLeavePending.current) {
        saveAndLeavePending.current = false;
        return;
      }
      if (r.authoriseError) {
        if (r.statusHint === "posted_unauthorised") {
          toast.error("Journal posted — retry Authorise to link status");
        } else {
          toast.error("Saved as draft — authorise failed");
        }
        navigationGuard.bypassNextNavigation();
        navigate({
          to: "/purchases/credit-notes/$creditNoteId",
          params: { creditNoteId: r.id },
        });
        return;
      }
      toast.success(r.journalId ? "Credit note authorised and posted" : "Draft credit note saved");
      if (r.allocationError)
        toast.error(`Not applied to the bill: ${friendlyAuthError(r.allocationError)}`);
      navigationGuard.bypassNextNavigation();
      navigate({
        to: "/purchases/credit-notes/$creditNoteId",
        params: { creditNoteId: r.id },
      });
    },
    onError: (e) => toast.error(friendlyAuthError(e)),
  });

  const requiredQueries = [suppliersQ, accountsQ, billsQ];
  const optionsReady = requiredQueries.every((query) => query.isSuccess);
  const blocked =
    mutation.isPending ||
    anyInvalid ||
    incomplete ||
    fxInvalid ||
    !contactId ||
    totalMinor <= 0 ||
    !optionsReady;
  const navigationGuard = useTransactionNavigationGuard({
    dirty:
      formHydrated && baselineSnapshot.current !== null && baselineSnapshot.current !== snapshot(),
    title: "Leave this supplier credit note?",
    description:
      "Your supplier credit note has unsaved changes. Save a draft before leaving, discard the changes, or stay and continue editing.",
    saveDraft: async () => {
      saveAndLeavePending.current = true;
      try {
        await mutation.mutateAsync(false);
      } catch (error) {
        saveAndLeavePending.current = false;
        throw error;
      }
    },
    canSaveDraft:
      Boolean(contactId) &&
      !anyInvalid &&
      !incomplete &&
      !fxInvalid &&
      totalMinor > 0 &&
      optionsReady,
    saving: mutation.isPending,
  });

  if (requiredQueries.some((query) => query.isError))
    return (
      <QueryErrorState queries={requiredQueries} title="Could not load supplier credit options" />
    );

  if (!companyId) return <EmptyState title="No organisation" description="Select a company." />;
  if (suppliersQ.isPending || accountsQ.isPending) return <LoadingState />;

  return (
    <TransactionWorkspace
      fullScreen
      title="New credit note"
      description="Reduce AP and reverse expense/tax on authorise. Pick a bill to copy its lines and apply the credit to it."
      breadcrumbs={[
        { label: "Purchases", to: "/purchases" },
        { label: "Credit notes", to: "/purchases/credit-notes" },
        { label: "New" },
      ]}
      meta={<StatusBadge status="draft" label={savedCreditNoteId ? "Saved draft" : "Draft"} />}
      children={navigationGuard.dialog}
      details={
        <FormGrid columns={4}>
          <FormControlShell width="contact">
            <Label>Supplier</Label>
            <ContactLookup
              ariaLabel="Supplier"
              contacts={((suppliersQ.data ?? []) as Array<{ id: string; name: string }>).map(
                (supplier) => ({ ...supplier, kind: "supplier" }),
              )}
              value={contactId}
              companyId={companyId}
              placeholder="Select supplier"
              allowClear={false}
              canCreate={can("contacts.manage")}
              createTitle="New supplier"
              renderCreate={
                can("contacts.manage")
                  ? (ctx) => <ContactCreateForm companyId={companyId} kind="supplier" ctx={ctx} />
                  : undefined
              }
              onChange={(v) => {
                setContactId(v);
                setBillId("");
                setBillCurrency(null);
              }}
            />
          </FormControlShell>
          <FormControlShell width="date">
            <Label>Date</Label>
            <Input type="date" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} />
          </FormControlShell>
          <FormControlShell width="contact" className="sm:col-span-2">
            <Label>Credit from a bill (optional)</Label>
            <LookupSelect
              ariaLabel="Credit from bill"
              disabled={!contactId}
              allowClear={false}
              value={billId || "__none__"}
              onChange={(v) => void chooseBill(v)}
              placeholder={contactId ? "Not linked to a bill" : "Choose a supplier first"}
              searchPlaceholder="Search bill reference or date"
              options={[
                { id: "__none__", label: "Not linked to a bill" },
                ...openBills.map((b) => ({
                  id: b.id,
                  label: b.display_reference ?? b.bill_number ?? b.id.slice(0, 8),
                  description: `${b.bill_date} — owes ${fromMinorUnits(b.balance_due_minor, b.currency_code)}`,
                  meta: b.currency_code,
                  keywords: `${b.display_reference ?? ""} ${b.bill_number ?? ""} ${b.bill_date}`,
                })),
              ]}
            />
            {chosenBill ? (
              <p className="text-xs text-muted-foreground">
                On authorise, {fromMinorUnits(allocateMinor, currency)} {currency} is applied to
                this bill (it still owes{" "}
                {fromMinorUnits(
                  billOutstandingMinor({
                    total_minor: chosenBill.total_minor,
                    amount_paid_minor: chosenBill.amount_paid_minor,
                    amount_credited_minor: chosenBill.amount_credited_minor,
                  }),
                  currency,
                )}
                ).
              </p>
            ) : null}
          </FormControlShell>
          {foreign ? (
            <FormControlShell width="money">
              <Label>
                Exchange rate ({currency} to {baseCurrency})
              </Label>
              <Input
                value={fxRate}
                inputMode="decimal"
                placeholder="Leave blank to use the stored rate"
                aria-invalid={fxInvalid}
                onChange={(e) => setFxRate(e.target.value)}
              />
            </FormControlShell>
          ) : null}
          <FormControlShell width="full" className="sm:col-span-2 xl:col-span-4">
            <Label>Memo</Label>
            <Textarea
              value={memo}
              maxLength={500}
              rows={1}
              className="lb-spreadsheet-wrap min-h-8"
              onChange={(e) => setMemo(e.target.value)}
            />
          </FormControlShell>
        </FormGrid>
      }
      lines={
        <EditableLineItemGrid
          aria-label="Credit note lines"
          columns={[
            {
              id: "description",
              header: "Description",
              widthPx: 280,
              minWidthPx: 200,
              fluid: true,
            },
            { id: "account", header: "Account", widthPx: 200, minWidthPx: 140 },
            { id: "net", header: "Net", align: "right", widthPx: 110, minWidthPx: 88 },
            { id: "tax", header: "Tax", align: "right", widthPx: 110, minWidthPx: 88 },
            { id: "actions", header: "", widthPx: 48, minWidthPx: 40, resizable: false },
          ]}
          onAddRow={() => setLines((ls) => [...ls, blankLine()])}
          addRowLabel="Add line"
        >
          {lines.map((l, i) => (
            <TableRow key={l.key}>
              <TableCell className="p-0 align-top">
                <Textarea
                  data-cn-cell={`${i}-0`}
                  aria-label={`Line ${i + 1} description`}
                  placeholder="Description"
                  value={l.description}
                  rows={1}
                  className="lb-spreadsheet-wrap min-h-8"
                  onChange={(e) => update(l.key, { description: e.target.value })}
                  onKeyDown={(e) => onCreditLineKeyDown(e, i, 0)}
                />
              </TableCell>
              <TableCell className="p-0 align-middle">
                <AccountLookup
                  ariaLabel={`Line ${i + 1} account`}
                  accounts={accounts}
                  value={l.accountId}
                  onChange={(v) => update(l.key, { accountId: v })}
                  companyId={companyId}
                  placeholder="Account"
                  allowClear={false}
                  canCreate={can("accounts.manage")}
                  createTitle="New account"
                  renderCreate={
                    can("accounts.manage")
                      ? (ctx) => (
                          <AccountCreateForm
                            companyId={companyId}
                            currency={currency}
                            initialKind="expense"
                            ctx={ctx}
                          />
                        )
                      : undefined
                  }
                />
              </TableCell>
              <TableCell className="p-0 align-middle">
                <Input
                  data-cn-cell={`${i}-1`}
                  aria-label={`Line ${i + 1} net`}
                  value={l.net}
                  inputMode="decimal"
                  className="h-8 rounded-none border-0 bg-transparent text-right shadow-none"
                  aria-invalid={tryParseMinor(l.net || "0", currency) === null}
                  onChange={(e) => update(l.key, { net: e.target.value })}
                  onKeyDown={(e) => onCreditLineKeyDown(e, i, 1)}
                  onPaste={(e) => onCreditMoneyPaste(e, i, "net")}
                />
              </TableCell>
              <TableCell className="p-0 align-middle">
                <Input
                  data-cn-cell={`${i}-2`}
                  aria-label={`Line ${i + 1} tax`}
                  value={l.tax}
                  inputMode="decimal"
                  className="h-8 rounded-none border-0 bg-transparent text-right shadow-none"
                  aria-invalid={tryParseMinor(l.tax || "0", currency) === null}
                  onChange={(e) => update(l.key, { tax: e.target.value })}
                  onKeyDown={(e) => onCreditLineKeyDown(e, i, 2)}
                  onPaste={(e) => onCreditMoneyPaste(e, i, "tax")}
                />
              </TableCell>
              <TableCell className="p-0 align-middle">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={lines.length === 1}
                  aria-label={`Remove line ${i + 1}`}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </EditableLineItemGrid>
      }
      totals={
        <TotalsSummary
          lines={[
            {
              id: "net",
              label: "Net",
              value: `${fromMinorUnits(netMinorTotal, currency)} ${currency}`,
            },
            {
              id: "tax",
              label: "Tax",
              value: `${fromMinorUnits(taxMinorTotal, currency)} ${currency}`,
              emphasis: "muted",
            },
            {
              id: "total",
              label: "Credit total",
              value: `${fromMinorUnits(totalMinor, currency)} ${currency}`,
              emphasis: "total",
            },
          ]}
        />
      }
      support={
        <DocumentRecordPanel
          ref={recordRef}
          entityType="purchase_credit_note"
          entityId={null}
          audience="supplier"
        />
      }
      stickyActions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={blocked || !can("purchases.draft")}
            onClick={() => mutation.mutate(false)}
          >
            Save draft
          </Button>
          <Button
            size="sm"
            disabled={blocked || !can("purchases.authorise")}
            onClick={() => mutation.mutate(true)}
          >
            {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Authorise & post
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/purchases/credit-notes">Cancel</Link>
          </Button>
        </div>
      }
    />
  );
}
