"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useActiveCompany } from "@/hooks/use-active-company";
import { listAccounts } from "@/lib/accounting/accounting.functions";
import { listCustomers } from "@/lib/sales/sales.functions";
import { listSuppliers } from "@/lib/purchases/purchases.functions";
import {
  listUndepositedReceipts,
  saveMoneyDocument,
} from "@/lib/create-new/money-documents.functions";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  DocumentRecordPanel,
  type DocumentRecordHandle,
} from "@/components/documents/DocumentRecordPanel";
import { moneyRecordMeta } from "@/lib/documents/record-activity";
import { AccountLookup, ContactLookup } from "@/components/lookup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EditableLineItemGrid } from "@/components/common/EditableLineItemGrid";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import { Trash2 } from "lucide-react";
import { TransactionWorkspace } from "@/components/workspace/TransactionWorkspace";
import { useTransactionNavigationGuard } from "@/components/workspace/use-transaction-navigation-guard";
import { FormControlShell, FormGrid } from "@/components/common/form-layout";
import type { FormControlWidth } from "@/lib/ui/form-density";
import { TotalsSummary } from "@/components/common/TotalsSummary";
import { StatusBadge } from "@/components/common/StatusBadge";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { LoadingState } from "@/components/common/states";
import { fromMinorUnits, toMinorUnits } from "@/lib/accounting/money";
import { tryParseMinor } from "@/lib/purchases/money-input";
import {
  createSpendMoneyLines,
  emptySpendMoneyLine,
  sumSpendMoneyLinesMinor,
  type SpendMoneyLine,
} from "@/lib/banking/spend-money-lines";
import { interpretLineGridKey } from "@/lib/ui/line-grid-keyboard";
import { parseLineGridClipboard } from "@/lib/ui/line-grid-paste";
import type { BankAdjustmentType } from "@/lib/create-new/journal-contracts";

type Kind =
  | "sales_receipt"
  | "customer_refund"
  | "supplier_refund"
  | "receive_money"
  | "bank_deposit"
  | "card_payment"
  | "bank_adjustment";

const TITLES: Record<Kind, string> = {
  sales_receipt: "Sales receipt",
  customer_refund: "Customer refund",
  supplier_refund: "Supplier refund",
  receive_money: "Receive money",
  bank_deposit: "Bank deposit",
  card_payment: "Credit card payment",
  bank_adjustment: "Bank adjustment",
};

export function MoneyDocumentPanel({
  kind,
  initialBankAccountId,
  returnTo,
}: {
  kind: Kind;
  /** Prefill bank account from Banking account context or deep link. */
  initialBankAccountId?: string;
  returnTo?: string;
}) {
  const { company } = useActiveCompany();
  const navigate = useNavigate();
  const companyId = company?.id;
  const currency = company?.base_currency ?? "GBP";
  const today = new Date().toISOString().slice(0, 10);
  const qc = useQueryClient();
  const idempotencyKey = useRef(crypto.randomUUID());
  const save = useServerFn(saveMoneyDocument);
  const fetchAccounts = useServerFn(listAccounts);
  const fetchCustomers = useServerFn(listCustomers);
  const fetchSuppliers = useServerFn(listSuppliers);
  const fetchUndeposited = useServerFn(listUndepositedReceipts);

  const [date, setDate] = useState(today);
  const [contactId, setContactId] = useState("");
  const [bankAccountId, setBankAccountId] = useState(initialBankAccountId ?? "");
  const [counterAccountId, setCounterAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [lines, setLines] = useState<SpendMoneyLine[]>(() => createSpendMoneyLines());
  const [taxAmount, setTaxAmount] = useState("0");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [memo, setMemo] = useState("");
  const [settlement, setSettlement] = useState<"bank" | "undeposited">("bank");
  const [adjustmentType, setAdjustmentType] = useState<BankAdjustmentType>("bank_fee");
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);
  const recordRef = useRef<DocumentRecordHandle>(null);
  const recordMeta = moneyRecordMeta(kind);
  const addAnotherPending = useRef(false);
  const isReceiveMoney = kind === "receive_money";
  const rolledLines = useMemo(() => sumSpendMoneyLinesMinor(lines, currency), [lines, currency]);
  const receiveTaxMinor = tryParseMinor(taxAmount || "0", currency);
  const currentFormSnapshot = JSON.stringify({
    kind,
    date,
    contactId,
    bankAccountId,
    counterAccountId,
    amount,
    taxAmount,
    description,
    reference,
    memo,
    settlement,
    adjustmentType,
    sourceIds,
    lines: isReceiveMoney
      ? lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        }))
      : null,
  });
  const baselineSnapshot = useRef(currentFormSnapshot);

  useEffect(() => {
    setRecordId(null);
    setLines(createSpendMoneyLines());
  }, [kind]);

  useEffect(() => {
    if (initialBankAccountId) setBankAccountId(initialBankAccountId);
  }, [initialBankAccountId]);

  const accountsQ = useQuery({
    queryKey: ["accounts", companyId],
    enabled: Boolean(companyId),
    queryFn: () => fetchAccounts({ data: { companyId: companyId! } }),
  });
  const contactsQ = useQuery({
    queryKey: ["money-contacts", companyId, kind],
    enabled:
      Boolean(companyId) &&
      kind !== "bank_deposit" &&
      kind !== "card_payment" &&
      kind !== "bank_adjustment",
    queryFn: () =>
      kind === "supplier_refund"
        ? fetchSuppliers({ data: { companyId: companyId! } })
        : fetchCustomers({ data: { companyId: companyId! } }),
  });
  const undepositedQ = useQuery({
    queryKey: ["undeposited", companyId],
    enabled: Boolean(companyId) && kind === "bank_deposit",
    queryFn: () => fetchUndeposited({ data: { companyId: companyId! } }),
  });

  const accounts = (accountsQ.data ?? []) as Array<{
    id: string;
    code: string;
    name: string;
    account_type: string;
    is_postable: boolean;
    is_active: boolean;
  }>;
  const postable = accounts.filter((account) => account.is_active && account.is_postable);
  const banks = postable.filter((account) => account.account_type === "asset");
  const liabilities = postable.filter((account) => account.account_type === "liability");
  const contacts = (contactsQ.data ?? []) as Array<{ id: string; name: string }>;

  const needsContact =
    kind === "sales_receipt" ||
    kind === "customer_refund" ||
    kind === "supplier_refund" ||
    kind === "receive_money";
  const needsIncome = kind === "sales_receipt" || kind === "receive_money";

  const lineKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    column: "description" | "quantity" | "unitPrice",
  ) => {
    const columns = ["description", "quantity", "unitPrice"] as const;
    const columnIndex = columns.indexOf(column);
    const action = interpretLineGridKey(event.key, {
      shiftKey: event.shiftKey,
      atLastRow: rowIndex === lines.length - 1,
      atLastCol: columnIndex === columns.length - 1,
    });
    if (action.type === "none") return;
    if (action.type === "add-row") {
      event.preventDefault();
      setLines((current) => [...current, emptySpendMoneyLine()]);
      queueMicrotask(() =>
        document
          .querySelector<HTMLElement>(`[data-receive-money-cell="${rowIndex + 1}-${column}"]`)
          ?.focus(),
      );
      return;
    }
    if (
      action.type === "move" &&
      (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      const nextRow = Math.max(0, Math.min(lines.length - 1, rowIndex + action.rowDelta));
      document
        .querySelector<HTMLElement>(`[data-receive-money-cell="${nextRow}-${column}"]`)
        ?.focus();
    }
  };

  const lineNumericPaste = (
    event: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    column: "quantity" | "unitPrice",
  ) => {
    const grid = parseLineGridClipboard(event.clipboardData.getData("text"));
    if (grid.length <= 1 && (grid[0]?.length ?? 0) <= 1) return;
    event.preventDefault();
    const columns = ["quantity", "unitPrice"] as const;
    const startColumn = columns.indexOf(column);
    setLines((current) => {
      const next = current.map((line) => ({ ...line }));
      for (let row = 0; row < grid.length; row++) {
        const targetRow = rowIndex + row;
        while (next.length <= targetRow) next.push(emptySpendMoneyLine());
        for (let col = 0; col < (grid[row]?.length ?? 0); col++) {
          const field = columns[startColumn + col];
          if (!field) break;
          next[targetRow] = { ...next[targetRow]!, [field]: grid[row]?.[col] ?? "" };
        }
      }
      return next;
    });
  };

  const saveM = useMutation({
    mutationFn: () =>
      save({
        data: {
          companyId: companyId!,
          kind,
          documentDate: date,
          idempotencyKey: idempotencyKey.current,
          currencyCode: currency,
          ...(contactId ? { contactId } : {}),
          ...(bankAccountId ? { bankAccountId } : {}),
          ...(counterAccountId ? { counterAccountId } : {}),
          settlement,
          amount: isReceiveMoney
            ? rolledLines.netMinor === null
              ? "0"
              : fromMinorUnits(rolledLines.netMinor, currency)
            : amount,
          taxAmount,
          description: isReceiveMoney
            ? (rolledLines.memoFromLines.split(";")[0]?.trim() ?? "") || "Receive money"
            : description,
          reference,
          memo: isReceiveMoney
            ? [memo.trim(), rolledLines.memoFromLines].filter(Boolean).join(" — ").slice(0, 500)
            : memo,
          ...(kind === "bank_adjustment" ? { adjustmentType } : {}),
          ...(kind === "bank_deposit" ? { sourceIds } : {}),
        },
      }),
    onSuccess: async (result) => {
      setError(null);
      try {
        await recordRef.current?.flush(result.id);
      } catch (e) {
        toast.error(`Posted, but notes or files could not be stored: ${friendlyAuthError(e)}`);
      }
      setRecordId(result.id);
      toast.success(result.replayed ? "This document was already saved" : `${TITLES[kind]} posted`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["money-documents", companyId] }),
        qc.invalidateQueries({ queryKey: ["undeposited", companyId] }),
        qc.invalidateQueries({ queryKey: ["banking-counts", companyId] }),
        qc.invalidateQueries({ queryKey: ["bank-transactions"] }),
      ]);
      const stayOpen = addAnotherPending.current;
      addAnotherPending.current = false;
      // Fresh key so the next post is never mistaken for a replay.
      idempotencyKey.current = crypto.randomUUID();
      setAmount("");
      if (isReceiveMoney) {
        const resetLines = createSpendMoneyLines();
        setLines(resetLines);
        if (stayOpen) {
          baselineSnapshot.current = JSON.stringify({
            kind,
            date,
            contactId,
            bankAccountId,
            counterAccountId,
            amount: "",
            taxAmount: "0",
            description: "",
            reference: "",
            memo: "",
            settlement,
            adjustmentType,
            sourceIds: [],
            lines: resetLines.map((line) => ({
              description: line.description,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            })),
          });
        }
      }
      setTaxAmount("0");
      setDescription("");
      setReference("");
      setMemo("");
      setSourceIds([]);
      setRecordId(null);
      if (!stayOpen) {
        navigationGuard.bypassNextNavigation();
        if (returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")) {
          void navigate({ to: returnTo as never });
        } else {
          void navigate({ to: "/banking/money-documents" });
        }
      }
    },
    onError: (e) => setError(friendlyAuthError(e)),
  });

  const navigationGuard = useTransactionNavigationGuard({
    dirty: baselineSnapshot.current !== currentFormSnapshot,
    title: `Leave this ${TITLES[kind].toLowerCase()}?`,
    description:
      "This transaction has not been posted. Discard the changes or stay and continue editing.",
    saving: saveM.isPending,
  });

  const help = useMemo(() => {
    if (kind === "sales_receipt")
      return "Posts cash and income. It does not create an unpaid receivable.";
    if (kind === "receive_money")
      return "A direct receipt. It is not an invoice payment or a sales receipt.";
    if (kind === "bank_deposit")
      return "Moves undeposited receipts into the selected bank. A receipt can be deposited once.";
    if (kind === "card_payment")
      return "Pays a credit-card liability from a bank account. It is not an expense.";
    if (kind === "customer_refund" || kind === "supplier_refund")
      return "Limited to the contact's remaining credit or overpayment.";
    return "Posts through the ledger. A locked period will reject the date.";
  }, [kind]);

  const receiveMoneyInvalid =
    isReceiveMoney &&
    (rolledLines.netMinor === null ||
      rolledLines.netMinor <= 0 ||
      receiveTaxMinor === null ||
      receiveTaxMinor < 0n ||
      !contactId ||
      !bankAccountId ||
      !counterAccountId);

  if (!companyId) return null;

  const requiredQueries = [
    accountsQ,
    ...(kind !== "bank_deposit" && kind !== "card_payment" && kind !== "bank_adjustment"
      ? [contactsQ]
      : []),
    ...(kind === "bank_deposit" ? [undepositedQ] : []),
  ];
  if (requiredQueries.some((query) => query.isPending)) {
    return <LoadingState />;
  }
  if (requiredQueries.some((query) => query.isError)) {
    return (
      <QueryErrorState queries={requiredQueries} title="Could not load money document options" />
    );
  }
  const optionsReady = requiredQueries.every((query) => query.isSuccess);

  const moneyTotals = (() => {
    try {
      const amountMinor = amount.trim() ? toMinorUnits(amount, currency) : 0n;
      const taxMinor = taxAmount.trim() ? toMinorUnits(taxAmount, currency) : 0n;
      const totalMinor = amountMinor + (needsIncome ? taxMinor : 0n);
      return {
        amount: fromMinorUnits(amountMinor, currency),
        tax: fromMinorUnits(taxMinor, currency),
        total: fromMinorUnits(totalMinor, currency),
      };
    } catch {
      return null;
    }
  })();

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (receiveMoneyInvalid) return;
        addAnotherPending.current = kind === "receive_money";
        setError(null);
        saveM.mutate();
      }}
    >
      <TransactionWorkspace
        fullScreen
        title={TITLES[kind]}
        description={help}
        breadcrumbs={
          kind === "receive_money"
            ? [{ label: "Banking", to: "/banking" }, { label: "Receive money" }]
            : [
                { label: "Banking", to: "/banking" },
                { label: "Bank documents", to: "/banking/money-documents" },
                { label: TITLES[kind] },
              ]
        }
        meta={<StatusBadge status={recordId ? "posted" : "draft"} />}
        children={navigationGuard.dialog}
        stickyActions={
          <div className="flex flex-wrap gap-2">
            {kind === "receive_money" ? (
              <Button type="button" variant="outline" size="sm" asChild>
                <Link to="/banking">Cancel</Link>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saveM.isPending || !optionsReady || receiveMoneyInvalid}
              onClick={() => {
                addAnotherPending.current = true;
                setError(null);
                saveM.mutate();
              }}
            >
              Save & add another
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saveM.isPending || !optionsReady || receiveMoneyInvalid}
              onClick={() => {
                addAnotherPending.current = false;
                setError(null);
                saveM.mutate();
              }}
            >
              {saveM.isPending ? "Posting…" : "Save & post"}
            </Button>
          </div>
        }
        lines={
          isReceiveMoney ? (
            <EditableLineItemGrid
              aria-label="Receive money lines"
              columns={[
                { id: "description", header: "Description", minWidthPx: 240, fluid: true },
                { id: "qty", header: "Qty", align: "right", widthPx: 72, minWidthPx: 64 },
                {
                  id: "price",
                  header: "Unit price",
                  align: "right",
                  widthPx: 120,
                  minWidthPx: 96,
                },
                {
                  id: "amount",
                  header: "Amount",
                  align: "right",
                  widthPx: 128,
                  minWidthPx: 104,
                  resizable: false,
                },
                { id: "actions", header: "", widthPx: 48, minWidthPx: 40, resizable: false },
              ]}
              onAddRow={() => setLines((current) => [...current, emptySpendMoneyLine()])}
              addRowLabel="Add line"
              footer={
                <TotalsSummary
                  lines={[
                    {
                      id: "net",
                      label: "Net",
                      value: fromMinorUnits(rolledLines.netMinor ?? 0, currency),
                    },
                    {
                      id: "tax",
                      label: "Tax",
                      value:
                        receiveTaxMinor === null
                          ? "—"
                          : fromMinorUnits(Number(receiveTaxMinor), currency),
                      emphasis: "muted",
                    },
                    {
                      id: "total",
                      label: "Total",
                      value: fromMinorUnits(
                        (rolledLines.netMinor ?? 0) + Number(receiveTaxMinor ?? 0n),
                        currency,
                      ),
                      emphasis: "total",
                    },
                  ]}
                />
              }
            >
              {lines.map((line, index) => {
                const quantity = Number(line.quantity);
                const unit = tryParseMinor(line.unitPrice || "0", currency);
                const lineMinor =
                  Number.isFinite(quantity) && unit !== null
                    ? Math.round(quantity * Number(unit))
                    : null;
                return (
                  <TableRow key={line.id}>
                    <TableCell className="p-0">
                      <Input
                        data-receive-money-cell={`${index}-description`}
                        aria-label={`Line ${index + 1} description`}
                        value={line.description}
                        placeholder="What was received"
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((row) =>
                              row.id === line.id
                                ? { ...row, description: event.target.value }
                                : row,
                            ),
                          )
                        }
                        onKeyDown={(event) => lineKeyDown(event, index, "description")}
                      />
                    </TableCell>
                    <TableCell className="p-0">
                      <Input
                        data-receive-money-cell={`${index}-quantity`}
                        aria-label={`Line ${index + 1} quantity`}
                        value={line.quantity}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((row) =>
                              row.id === line.id ? { ...row, quantity: event.target.value } : row,
                            ),
                          )
                        }
                        onKeyDown={(event) => lineKeyDown(event, index, "quantity")}
                        onPaste={(event) => lineNumericPaste(event, index, "quantity")}
                      />
                    </TableCell>
                    <TableCell className="p-0">
                      <Input
                        data-receive-money-cell={`${index}-unitPrice`}
                        aria-label={`Line ${index + 1} unit price`}
                        value={line.unitPrice}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((row) =>
                              row.id === line.id ? { ...row, unitPrice: event.target.value } : row,
                            ),
                          )
                        }
                        onKeyDown={(event) => lineKeyDown(event, index, "unitPrice")}
                        onPaste={(event) => lineNumericPaste(event, index, "unitPrice")}
                      />
                    </TableCell>
                    <TableCell className="px-2 text-right tabular-nums text-sm">
                      {lineMinor === null ? "—" : fromMinorUnits(lineMinor, currency)}
                    </TableCell>
                    <TableCell className="p-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove line ${index + 1}`}
                        disabled={lines.length <= 1}
                        onClick={() =>
                          setLines((current) => current.filter((row) => row.id !== line.id))
                        }
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </EditableLineItemGrid>
          ) : undefined
        }
        totals={
          moneyTotals && kind !== "bank_deposit" && !isReceiveMoney ? (
            <TotalsSummary
              lines={[
                { id: "amount", label: "Amount", value: moneyTotals.amount },
                ...(needsIncome
                  ? [
                      {
                        id: "tax",
                        label: "Tax",
                        value: moneyTotals.tax,
                        emphasis: "muted" as const,
                      },
                    ]
                  : []),
                {
                  id: "total",
                  label: "Total",
                  value: moneyTotals.total,
                  emphasis: "total" as const,
                },
              ]}
            />
          ) : null
        }
        details={
          <div className="space-y-4">
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <FormGrid columns={4}>
              <Field label="Date" width="date">
                <Input
                  aria-label="Date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
              <Field label="Reference">
                <Input
                  aria-label="Reference"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </Field>
              {needsContact ? (
                <Field
                  width="contact"
                  label={
                    kind === "supplier_refund"
                      ? "Supplier"
                      : kind === "receive_money"
                        ? "Payer"
                        : "Customer"
                  }
                >
                  <ContactLookup
                    ariaLabel={
                      kind === "supplier_refund"
                        ? "Supplier"
                        : kind === "receive_money"
                          ? "Payer"
                          : "Customer"
                    }
                    contacts={contacts}
                    value={contactId}
                    onChange={setContactId}
                    companyId={companyId}
                    createKind={kind === "supplier_refund" ? "supplier" : "customer"}
                    placeholder="Select"
                    allowClear={false}
                    loading={contactsQ.isPending}
                    error={contactsQ.isError ? friendlyAuthError(contactsQ.error) : null}
                    onRetry={() => void contactsQ.refetch()}
                  />
                </Field>
              ) : null}
              {kind !== "bank_deposit" && !isReceiveMoney ? (
                <Field label="Amount" width="money">
                  <Input
                    aria-label="Amount"
                    required
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
              ) : null}
              {needsIncome ? (
                <Field label="Tax" width="money">
                  <Input
                    aria-label="Tax"
                    inputMode="decimal"
                    value={taxAmount}
                    onChange={(e) => setTaxAmount(e.target.value)}
                  />
                </Field>
              ) : null}
              <Field
                width="contact"
                label={kind === "card_payment" ? "Pay from bank" : "Bank or clearing account"}
              >
                <AccountLookup
                  ariaLabel={kind === "card_payment" ? "Pay from bank" : "Bank or clearing account"}
                  accounts={banks}
                  value={bankAccountId}
                  onChange={setBankAccountId}
                  companyId={companyId}
                  purpose="posting"
                  createKind="bank"
                  placeholder="Select"
                  allowClear={false}
                  loading={accountsQ.isPending}
                  error={accountsQ.isError ? friendlyAuthError(accountsQ.error) : null}
                  onRetry={() => void accountsQ.refetch()}
                />
              </Field>
              {needsIncome && !isReceiveMoney ? (
                <Field
                  label={isReceiveMoney ? "Income account (all lines)" : "Income account"}
                  width="contact"
                >
                  <AccountLookup
                    ariaLabel={isReceiveMoney ? "Income account for all lines" : "Income account"}
                    accounts={postable}
                    value={counterAccountId}
                    onChange={setCounterAccountId}
                    companyId={companyId}
                    purpose="posting"
                    createKind="revenue"
                    placeholder={isReceiveMoney ? "Shared by all lines" : "Select"}
                    allowClear={false}
                    loading={accountsQ.isPending}
                    error={accountsQ.isError ? friendlyAuthError(accountsQ.error) : null}
                    onRetry={() => void accountsQ.refetch()}
                  />
                </Field>
              ) : null}
              {kind === "card_payment" ? (
                <Field label="Credit card liability" width="contact">
                  <AccountLookup
                    ariaLabel="Credit card liability"
                    accounts={liabilities}
                    value={counterAccountId}
                    onChange={setCounterAccountId}
                    companyId={companyId}
                    purpose="posting"
                    createKind="credit_card"
                    placeholder="Select"
                    allowClear={false}
                    loading={accountsQ.isPending}
                    error={accountsQ.isError ? friendlyAuthError(accountsQ.error) : null}
                    onRetry={() => void accountsQ.refetch()}
                  />
                </Field>
              ) : null}
              {kind === "bank_adjustment" ? (
                <>
                  <Field label="Adjustment">
                    <Select
                      value={adjustmentType}
                      onChange={(value) => setAdjustmentType(value as BankAdjustmentType)}
                      options={[
                        { value: "bank_fee", label: "Bank fee" },
                        { value: "interest_income", label: "Interest income" },
                        { value: "interest_expense", label: "Interest expense" },
                      ]}
                    />
                  </Field>
                  <Field label="Offset account" width="contact">
                    <AccountLookup
                      ariaLabel="Offset account"
                      accounts={postable}
                      value={counterAccountId}
                      onChange={setCounterAccountId}
                      companyId={companyId}
                      purpose="posting"
                      placeholder="Select"
                      allowClear={false}
                      loading={accountsQ.isPending}
                      error={accountsQ.isError ? friendlyAuthError(accountsQ.error) : null}
                      onRetry={() => void accountsQ.refetch()}
                    />
                  </Field>
                </>
              ) : null}
              {needsIncome ? (
                <Field label="Description">
                  <Input
                    aria-label="Description"
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </Field>
              ) : null}
            </FormGrid>
            {needsIncome ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settlement === "undeposited"}
                  onChange={(e) => setSettlement(e.target.checked ? "undeposited" : "bank")}
                />
                Hold in the clearing account for a later bank deposit
              </label>
            ) : null}
            {kind === "bank_deposit" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Undeposited receipts</legend>
                {(
                  (undepositedQ.data ?? []) as Array<{
                    id: string;
                    document_date: string;
                    total_minor: number;
                    reference: string | null;
                    kind: string;
                  }>
                ).map((row) => (
                  <label key={row.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={sourceIds.includes(row.id)}
                      onChange={(e) =>
                        setSourceIds((current) =>
                          e.target.checked
                            ? [...current, row.id]
                            : current.filter((id) => id !== row.id),
                        )
                      }
                    />
                    {row.document_date} · {row.kind} · {(row.total_minor / 100).toFixed(2)}{" "}
                    {row.reference ?? ""}
                  </label>
                ))}
                {(undepositedQ.data ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No undeposited receipts for this organisation.
                  </p>
                ) : null}
              </fieldset>
            ) : null}
            <Field label="Memo">
              <Input aria-label="Memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </Field>
          </div>
        }
        support={
          recordMeta ? (
            <DocumentRecordPanel
              ref={recordRef}
              entityType={recordMeta.entityType}
              entityId={recordId}
              audience={recordMeta.audience}
            />
          ) : null
        }
      />
    </form>
  );
}

function Field({
  label,
  children,
  width = "default",
}: {
  label: string;
  children: ReactNode;
  width?: FormControlWidth;
}) {
  return (
    <FormControlShell width={width}>
      <Label>{label}</Label>
      {children}
    </FormControlShell>
  );
}

function Select({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <select
      className="h-[var(--lb-control-height)] w-full rounded-md border border-input bg-background px-2 text-sm"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {/* lookup-fixed-enum: Short schema or presentation enumeration, not selectable business records. */}

      <option value="">Select</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
