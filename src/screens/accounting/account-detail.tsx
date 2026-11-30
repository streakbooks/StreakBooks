import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { AccountForm } from "@/components/accounting/AccountForm";
import { CompanyEmptyState } from "@/components/common/company-empty";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCanDo } from "@/hooks/use-can";
import { kindSpec } from "@/lib/accounting/account-kinds";
import { signedBalance } from "@/lib/accounting/account-rules";
import { AUDIT_ACTION_LABELS } from "@/lib/accounting/chart-audit";
import {
  archiveChartAccount,
  getChartAccountActivity,
  getChartAccountDetail,
  restoreChartAccount,
  type ChartAccountDetail,
} from "@/lib/accounting/chart.functions";
import { todayIso } from "@/lib/accounting/fiscal-year";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { formatAmount, formatDate, formatDateTime, formatMoney } from "@/lib/format/format";

const CLASS_LABELS = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  expense: "Expense",
} as const;

export function ChartAccountDetailPage({ accountId }: { accountId: string }) {
  const { company, isPending } = useActiveCompany();
  if (isPending) return <LoadingState rows={6} />;
  if (!company) {
    return (
      <CompanyEmptyState
        title="No organisation"
        description="Choose an organisation to view its chart of accounts."
      />
    );
  }
  return (
    <AccountDetail
      accountId={accountId}
      companyId={company.id}
      locale={company.locale ?? null}
      dateFormat={company.date_format ?? null}
    />
  );
}

function AccountDetail({
  accountId,
  companyId,
  locale,
  dateFormat,
}: {
  accountId: string;
  companyId: string;
  locale: string | null;
  dateFormat: string | null;
}) {
  const queryClient = useQueryClient();
  const canManage = useCanDo("accounts.manage");
  const canPost = useCanDo("journals.manual");
  const fetchDetail = useServerFn(getChartAccountDetail);
  const archive = useServerFn(archiveChartAccount);
  const restore = useServerFn(restoreChartAccount);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"archive" | "restore" | null>(null);

  const detailQuery = useQuery({
    queryKey: ["chart-account-detail", companyId, accountId],
    queryFn: () => fetchDetail({ data: { companyId, accountId } }),
    retry: false,
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["chart-account-detail", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["chart-accounts", companyId] }),
      queryClient.invalidateQueries({ queryKey: ["accounts", companyId] }),
    ]);
  };

  const statusMutation = useMutation({
    mutationFn: (action: "archive" | "restore") =>
      action === "archive"
        ? archive({ data: { companyId, accountId } })
        : restore({ data: { companyId, accountId } }),
    onSuccess: async (_result, action) => {
      setConfirm(null);
      await refresh();
      toast.success(action === "archive" ? "Account archived" : "Account restored");
    },
    onError: (error) => {
      setConfirm(null);
      toast.error(friendlyAuthError(error));
    },
  });

  if (detailQuery.isPending) return <LoadingState rows={6} />;
  if (detailQuery.isError) {
    return (
      <QueryErrorState
        queries={[detailQuery]}
        title="Could not load this account"
        description="It may have been removed, or you may not have access to it."
      />
    );
  }

  const detail = detailQuery.data;
  const { account } = detail;
  const currency = detail.baseCurrency;
  const kindLabel = account.accountKind ? kindSpec(account.accountKind).label : "Unclassified";
  const signed = (debit: number, credit: number) =>
    account.accountKind
      ? signedBalance(account.accountKind, debit, credit)
      : account.normalBalance === "debit"
        ? debit - credit
        : credit - debit;
  const balance = account.normalBalance === "debit" ? detail.balanceMinor : -detail.balanceMinor;
  const locked = account.isSystem || account.isControl || account.isLocked;
  const title = `${account.code} ${account.name}`;

  return (
    <RecordWorkspace
      title={title}
      description={account.description || `${CLASS_LABELS[account.accountType]} · ${kindLabel}`}
      breadcrumbs={[
        { label: "Accounting", to: "/accounting" },
        { label: "Chart of accounts", to: "/accounting?tab=coa" },
        { label: account.code },
      ]}
      meta={
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline">{CLASS_LABELS[account.accountType]}</Badge>
          {account.isActive ? null : <Badge variant="secondary">Archived</Badge>}
          {account.isSystem ? <Badge variant="outline">System</Badge> : null}
          {account.isControl ? <Badge variant="outline">Control account</Badge> : null}
          {account.isHeader ? <Badge variant="outline">Header</Badge> : null}
        </div>
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link
              to="/reports/$reportId"
              params={{ reportId: "general-ledger" }}
              search={{ account: account.id }}
            >
              General ledger
            </Link>
          </Button>
          {canPost && account.isActive && account.isPostable ? (
            <Button asChild variant="outline">
              <Link to="/accounting/journals/new" search={{ mode: "post" }}>
                Post journal
              </Link>
            </Button>
          ) : null}
          {canManage && account.isActive && !locked ? (
            <Button variant="outline" onClick={() => setConfirm("archive")}>
              Archive
            </Button>
          ) : null}
          {canManage && !account.isActive ? (
            <Button variant="outline" onClick={() => setConfirm("restore")}>
              Restore
            </Button>
          ) : null}
          {canManage && account.isActive ? (
            <Button onClick={() => setEditing(true)}>Edit account</Button>
          ) : null}
        </div>
      }
      related={
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            label="Balance today"
            value={formatMoney(balance, currency, locale)}
            hint={`${account.normalBalance === "debit" ? "Debit" : "Credit"}-normal, ${currency}`}
          />
          <Stat
            label="This financial year"
            value={formatMoney(
              signed(account.ytdDebitMinor, account.ytdCreditMinor),
              currency,
              locale,
            )}
            hint={`${formatDate(detail.fiscalYear.start, locale, dateFormat)} – ${formatDate(detail.fiscalYear.end, locale, dateFormat)}`}
          />
          <Stat
            label="Debits / credits (all time)"
            value={`${formatMoney(account.debitMinor, currency, locale)} / ${formatMoney(account.creditMinor, currency, locale)}`}
          />
          <Stat label="Posted lines" value={String(account.transactionCount)} />
        </div>
      }
      insights={<AccountFacts detail={detail} locale={locale} />}
    >
      <ActivityCard
        companyId={companyId}
        accountId={accountId}
        currency={currency}
        normalBalance={account.normalBalance}
        defaultFrom={detail.fiscalYear.start}
        locale={locale}
        dateFormat={dateFormat}
      />

      {detail.children.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Sub-accounts</CardTitle>
            <CardDescription>Accounts reported under {account.name}.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {detail.children.map((child) => (
                <li key={child.id} className="flex items-center justify-between gap-3 py-2">
                  <Link
                    to="/accounting/accounts/$accountId"
                    params={{ accountId: child.id }}
                    className="min-w-0 truncate hover:underline"
                  >
                    <span className="font-mono text-xs">{child.code}</span> {child.name}
                  </Link>
                  {child.isActive ? null : <Badge variant="secondary">Archived</Badge>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <HistoryCard detail={detail} locale={locale} />

      <Sheet open={editing} onOpenChange={setEditing}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Edit account</SheetTitle>
          </SheetHeader>
          {editing ? (
            <div className="mt-4">
              <AccountForm
                companyId={companyId}
                currency={currency}
                account={account}
                onSaved={async () => {
                  setEditing(false);
                  await refresh();
                  toast.success("Account saved");
                }}
                onCancel={() => setEditing(false)}
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => (open ? undefined : setConfirm(null))}
        title={confirm === "restore" ? `Restore ${title}?` : `Archive ${title}?`}
        description={
          confirm === "restore"
            ? "The account becomes available again for new transactions. Its history is unchanged."
            : "The account is hidden from new transactions. Posted history and reports keep it. You can restore it later."
        }
        confirmLabel={confirm === "restore" ? "Restore account" : "Archive account"}
        tone={confirm === "archive" ? "destructive" : "default"}
        pending={statusMutation.isPending}
        onConfirm={() => {
          if (confirm) statusMutation.mutate(confirm);
        }}
      />
    </RecordWorkspace>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 pt-5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="truncate font-mono text-lg font-semibold tabular-nums" title={value}>
          {value}
        </p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function AccountFacts({ detail, locale }: { detail: ChartAccountDetail; locale: string | null }) {
  const { account } = detail;
  const facts: { label: string; value: ReactNode }[] = [
    { label: "Type", value: account.accountKind ? kindSpec(account.accountKind).label : "—" },
    { label: "Detail type", value: account.detailType || "—" },
    {
      label: "Parent account",
      value: detail.parent ? (
        <Link
          to="/accounting/accounts/$accountId"
          params={{ accountId: detail.parent.id }}
          className="hover:underline"
        >
          {detail.parent.code} {detail.parent.name}
        </Link>
      ) : (
        "None (top level)"
      ),
    },
    { label: "Currency", value: account.currencyCode || `${detail.baseCurrency} (base)` },
    { label: "Default tax code", value: detail.taxCodeName ?? "None" },
    { label: "Postable", value: account.isPostable ? "Yes" : "No (header)" },
  ];
  if (account.accountKind === "bank" || account.accountKind === "credit_card") {
    facts.push(
      { label: "Bank", value: account.bankName || "—" },
      { label: "Account number", value: account.accountNumberMasked || "—" },
      { label: "Payments enabled", value: account.isPaymentEnabled ? "Yes" : "No" },
    );
  }
  if (detail.createdAt)
    facts.push({ label: "Created", value: formatDateTime(detail.createdAt, locale) });
  if (detail.updatedAt)
    facts.push({ label: "Last changed", value: formatDateTime(detail.updatedAt, locale) });
  if (detail.archivedAt)
    facts.push({ label: "Archived", value: formatDateTime(detail.archivedAt, locale) });
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold">Account details</h2>
      <dl className="space-y-2.5 text-sm">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="break-words">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ActivityCard({
  companyId,
  accountId,
  currency,
  normalBalance,
  defaultFrom,
  locale,
  dateFormat,
}: {
  companyId: string;
  accountId: string;
  currency: string;
  normalBalance: "debit" | "credit";
  defaultFrom: string;
  locale: string | null;
  dateFormat: string | null;
}) {
  const fetchActivity = useServerFn(getChartAccountActivity);
  const [range, setRange] = useState({ from: defaultFrom, to: todayIso() });
  const [page, setPage] = useState(0);
  const valid = range.from !== "" && range.to !== "" && range.from <= range.to;
  const activityQuery = useQuery({
    queryKey: ["chart-account-activity", companyId, accountId, range.from, range.to, page],
    queryFn: () =>
      fetchActivity({ data: { companyId, accountId, from: range.from, to: range.to, page } }),
    enabled: valid,
    retry: false,
    placeholderData: (previous) => previous,
  });
  const show = (signedDebitMinusCredit: number) =>
    formatMoney(
      normalBalance === "debit" ? signedDebitMinusCredit : -signedDebitMinusCredit,
      currency,
      locale,
      { symbol: false, brackets: true },
    );
  const data = activityQuery.data;
  const pages = data ? Math.max(1, Math.ceil(data.totalCount / data.pageSize)) : 1;

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <CardTitle>Transactions</CardTitle>
          <CardDescription>Posted journal lines with a running balance.</CardDescription>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="activity-from" className="text-xs">
              From
            </Label>
            <Input
              id="activity-from"
              type="date"
              value={range.from}
              max={range.to}
              onChange={(event) => {
                setPage(0);
                setRange((r) => ({ ...r, from: event.target.value }));
              }}
              className="w-40"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="activity-to" className="text-xs">
              To
            </Label>
            <Input
              id="activity-to"
              type="date"
              value={range.to}
              min={range.from}
              onChange={(event) => {
                setPage(0);
                setRange((r) => ({ ...r, to: event.target.value }));
              }}
              className="w-40"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {!valid ? (
          <p role="alert" className="text-sm text-destructive">
            Choose a start date on or before the end date.
          </p>
        ) : activityQuery.isPending ? (
          <LoadingState rows={4} />
        ) : activityQuery.isError ? (
          <QueryErrorState queries={[activityQuery]} title="Could not load transactions" />
        ) : data && data.totalCount === 0 ? (
          <EmptyState
            compact
            title="No posted transactions in this range"
            description={`Opening balance ${show(data.openingBalanceMinor)}. Try a wider date range.`}
          />
        ) : data ? (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Transactions on this account</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Date
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Journal
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Description
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Debit
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Credit
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Balance
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono text-xs tabular-nums">
                  {page === 0 ? (
                    <tr className="border-b border-border/60 text-muted-foreground">
                      <td colSpan={5} className="py-2 pr-3 font-sans">
                        Opening balance
                      </td>
                      <td className="py-2 text-right">{show(data.openingBalanceMinor)}</td>
                    </tr>
                  ) : null}
                  {data.rows.map((row) => (
                    <tr key={row.lineId} className="border-b border-border/60">
                      <td className="whitespace-nowrap py-2 pr-3">
                        {formatDate(row.date, locale, dateFormat)}
                      </td>
                      <td className="py-2 pr-3">
                        <Link
                          to="/accounting"
                          search={{ tab: "journals", journal: row.journalId }}
                          className="hover:underline"
                        >
                          #{row.journalNumber}
                        </Link>
                      </td>
                      <td
                        className="max-w-[18rem] truncate py-2 pr-3 font-sans"
                        title={row.description || row.memo}
                      >
                        {row.description || row.memo || "—"}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {row.debitMinor ? formatAmount(row.debitMinor, currency, locale) : ""}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {row.creditMinor ? formatAmount(row.creditMinor, currency, locale) : ""}
                      </td>
                      <td className="py-2 text-right">{show(row.runningBalanceMinor)}</td>
                    </tr>
                  ))}
                  {page === pages - 1 ? (
                    <tr className="font-semibold">
                      <td colSpan={5} className="py-2 pr-3 font-sans">
                        Closing balance
                      </td>
                      <td className="py-2 text-right">{show(data.closingBalanceMinor)}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <nav
              className="flex items-center justify-between gap-2 text-sm"
              aria-label="Transaction pages"
            >
              <span className="text-muted-foreground">
                {data.totalCount} line{data.totalCount === 1 ? "" : "s"} · page {page + 1} of{" "}
                {pages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 0 || activityQuery.isFetching}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft aria-hidden="true" className="size-4" /> Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages - 1 || activityQuery.isFetching}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </nav>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function HistoryCard({ detail, locale }: { detail: ChartAccountDetail; locale: string | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>History</CardTitle>
        <CardDescription>
          Every change to this account, newest first. History cannot be edited.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {detail.history.length === 0 ? (
          <EmptyState compact title="No recorded changes" description="Changes will appear here." />
        ) : (
          <ol className="space-y-4">
            {detail.history.map((entry) => (
              <li key={entry.id} className="border-l-2 border-border pl-3">
                <p className="text-sm">
                  <span className="font-medium">{AUDIT_ACTION_LABELS[entry.action]}</span> by{" "}
                  {entry.actorName}
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatDateTime(entry.createdAt, locale)}
                  </span>
                </p>
                {entry.changes.length > 0 && entry.action !== "INSERT" ? (
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {entry.changes.map((change) => (
                      <li key={change.field}>
                        {change.label}: <span className="line-through">{change.from}</span> →{" "}
                        <span className="text-foreground">{change.to}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {detail.historyTruncated ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Showing the latest 100 changes. The full trail is in Reports → Audit trail.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
