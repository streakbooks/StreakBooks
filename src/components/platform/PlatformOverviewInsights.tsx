import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { LoadingState } from "@/components/common/states";
import { TableCard } from "@/components/common/table-card";
import { Panel } from "@/components/platform/admin-ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { alertItems, churnRate, trialConversion } from "@/lib/platform/customers";
import { getOverviewInsights } from "@/lib/platform/customers.functions";
import { statusLabel } from "@/lib/platform/subscriptions";
import { formatDay, formatInstant, formatMoney } from "@/lib/platform/subscription-format";
import { cn } from "@/lib/utils";

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 text-xs text-muted-foreground">{detail}</dd>
    </div>
  );
}

/** Proportion bars for small distributions (counts only; no decoration). */
function Distribution({
  label,
  rows,
}: {
  label: string;
  rows: { key: string; name: string; count: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No data yet.</p>;
  return (
    <ul className="grid gap-2" aria-label={label}>
      {rows.map((r) => (
        <li
          key={r.key}
          className="grid grid-cols-[minmax(8rem,12rem)_1fr_3rem] items-center gap-3 text-sm"
        >
          <span className="truncate">{r.name}</span>
          <span className="h-2 rounded-full bg-muted" aria-hidden>
            <span
              className="block h-2 rounded-full bg-primary"
              style={{ width: `${Math.round((r.count / max) * 100)}%` }}
            />
          </span>
          <span className="text-right tabular-nums">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Commercial and operational insight for the Platform Admin overview: trial conversion, churn,
 * renewals, payment failures, plan/industry mix, adoption and alerts. All values come from
 * platform_overview_insights; nothing is estimated in the browser.
 */
export function PlatformOverviewInsights() {
  const load = useServerFn(getOverviewInsights);
  const query = useQuery({
    queryKey: ["platform", "overview-insights"],
    queryFn: () => load(),
    retry: false,
  });
  if (query.isError) return <QueryErrorState queries={[query]} title="Could not load insights" />;
  const data = query.data;
  if (!data) return <LoadingState rows={4} />;
  const conversion = trialConversion(data.trials);
  const churn = churnRate(data.churn);
  const alerts = alertItems(data.alerts, data.paymentFailures.pastDue.length);

  return (
    <div className="space-y-6">
      <Panel title="Needs attention" description={`Measured ${formatInstant(data.measuredAt)}.`}>
        {alerts.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-success" aria-hidden /> Nothing needs attention
            right now.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label="Operational alerts">
            {alerts.map((a) => (
              <li
                key={a.key}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                  a.tone === "danger"
                    ? "border-destructive/30 bg-destructive-soft text-destructive-ink"
                    : "bg-warning-soft text-warning-ink",
                )}
              >
                <AlertTriangle className="size-4" aria-hidden />
                <span className="font-semibold tabular-nums">{a.count}</span> {a.label}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Subscription health">
        <Kpi
          label="Trial conversion (90 days)"
          value={conversion == null ? "—" : `${conversion}%`}
          detail={`${data.trials.converted90} converted · ${data.trials.expired90} expired · ${data.trials.active} trials active`}
        />
        <Kpi
          label="Paid churn (30 days)"
          value={churn == null ? "—" : `${churn}%`}
          detail={`${data.churn.cancelled30} cancelled · ${data.churn.scheduledToCancel} scheduled to cancel`}
        />
        <Kpi
          label="Renewals in 14 days"
          value={String(data.renewalsIn14Days)}
          detail={`${data.trials.endingIn7Days} trials end within 7 days`}
        />
        <Kpi
          label="Failed payments (30 days)"
          value={String(data.paymentFailures.failed30)}
          detail={`${data.paymentFailures.pastDue.length} subscriptions past due now`}
        />
      </dl>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="Upcoming renewals"
          description="Paid subscriptions renewing in the next 14 days."
        >
          {data.renewals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No renewals in the next 14 days.</p>
          ) : (
            <TableCard>
              <Table aria-label="Upcoming renewals">
                <TableHeader>
                  <TableRow>
                    <TableHead>Business</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Renews</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.renewals.map((r) => (
                    <TableRow key={r.companyId}>
                      <TableCell>
                        <Link
                          to="/platform/customers/$companyId"
                          params={{ companyId: r.companyId }}
                          className="font-medium hover:text-primary hover:underline"
                        >
                          {r.companyName}
                        </Link>
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.planCode} · {r.interval === "year" ? "yearly" : "monthly"}
                      </TableCell>
                      <TableCell>{formatDay(r.renewsAt)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {data.billingVisible ? formatMoney(r.amountMinor, r.currency) : "Hidden"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
        <Panel
          title="Past due"
          description="Subscriptions whose last payment failed. The provider retries automatically."
        >
          {data.paymentFailures.pastDue.length === 0 ? (
            <p className="text-sm text-muted-foreground">No subscriptions are past due.</p>
          ) : (
            <TableCard>
              <Table aria-label="Past due subscriptions">
                <TableHeader>
                  <TableRow>
                    <TableHead>Business</TableHead>
                    <TableHead>Provider</TableHead>
                    <TableHead>Since</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.paymentFailures.pastDue.map((r) => (
                    <TableRow key={r.companyId}>
                      <TableCell>
                        <Link
                          to="/platform/subscriptions/$companyId"
                          params={{ companyId: r.companyId }}
                          search={{ tab: "billing" }}
                          className="font-medium hover:text-primary hover:underline"
                        >
                          {r.companyName}
                        </Link>
                      </TableCell>
                      <TableCell className="capitalize">{r.provider}</TableCell>
                      <TableCell>{formatDay(r.since)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {data.billingVisible ? formatMoney(r.amountMinor, r.currency) : "Hidden"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel title="Subscriptions by status">
          <Distribution
            label="Subscriptions by status"
            rows={Object.entries(data.statuses)
              .sort((a, b) => b[1] - a[1])
              .map(([key, count]) => ({ key, name: statusLabel(key), count }))}
          />
        </Panel>
        <Panel title="Businesses by industry">
          <Distribution
            label="Businesses by industry"
            rows={data.industries.map((i) => ({ key: i.code, name: i.name, count: i.businesses }))}
          />
        </Panel>
        <Panel
          title="Product adoption this month"
          description={`Businesses with recorded usage, of ${data.adoption.activeBusinesses} active.`}
        >
          <Distribution
            label="Product adoption"
            rows={data.adoption.metrics.map((m) => ({
              key: m.metric,
              name: m.label,
              count: m.businesses,
            }))}
          />
        </Panel>
      </div>
    </div>
  );
}
