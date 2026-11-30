import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { SubscriptionActionDialog } from "@/components/platform/subscriptions/SubscriptionActionDialog";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { getPlatformSubscriptionAdminDetail } from "@/lib/billing/subscription-admin.functions";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import { getPlatformSubscriptionHistory } from "@/lib/platform/subscriptions.functions";
import {
  availableActions,
  daysUntil,
  paidProviderOverlap,
  providerLabels,
  statusLabel,
  type SubscriptionAction,
  type SubscriptionDetailTab,
  type SubscriptionHistory,
} from "@/lib/platform/subscriptions";
import {
  formatDay,
  formatInstant,
  formatMoney,
  formatPrice,
} from "@/lib/platform/subscription-format";
import { cn } from "@/lib/utils";

const tabLabels: Record<SubscriptionDetailTab, string> = {
  overview: "Overview",
  entitlements: "Entitlements and usage",
  billing: "Payments and invoices",
  history: "History",
};

const destructiveActions = new Set<SubscriptionAction>([
  "end-trial",
  "suspend",
  "revoke-complimentary",
  "cancel",
]);
const actionLabels: Record<SubscriptionAction, string> = {
  "change-plan": "Change plan",
  cancel: "Cancel subscription",
  "withdraw-cancellation": "Withdraw cancellation",
  "extend-trial": "Extend trial",
  "start-trial": "Start trial",
  "end-trial": "End trial",
  suspend: "Suspend",
  reactivate: "Reactivate",
  "grant-complimentary": "Grant complimentary access",
  "revoke-complimentary": "Revoke complimentary access",
  "set-limit": "Override a limit",
};

const sourceLabels: Record<string, string> = {
  kill_switch: "Global kill switch",
  suspension: "Suspension",
  industry: "Industry package",
  revoke: "Customer override (revoked)",
  grant: "Customer override",
  addon: "Add-on",
  trial: "Trial",
  plan: "Plan",
  default: "Catalogue default",
  rollout: "Rollout",
};

type Decision = { allowed?: boolean; limit?: number | null; source?: string };

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

function Panel({
  title,
  children,
  description,
}: {
  title: string;
  children: ReactNode;
  description?: string;
}) {
  return (
    <section className="space-y-3" aria-label={title}>
      <header>
        <h2 className="text-base font-semibold">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}

function relative(iso: string | null): string {
  const days = daysUntil(iso);
  if (days == null) return "";
  if (days < 0) return ` (${-days} days ago)`;
  if (days === 0) return " (today)";
  return ` (in ${days} days)`;
}

export function PlatformSubscriptionDetailScreen({
  companyId,
  tab,
}: {
  companyId: string;
  tab: SubscriptionDetailTab;
}) {
  const cache = useQueryClient();
  const loadContext = useServerFn(getPlatformContext);
  const loadDetail = useServerFn(getPlatformSubscriptionAdminDetail);
  const loadHistory = useServerFn(getPlatformSubscriptionHistory);
  const context = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => loadContext(),
    staleTime: 30000,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["platform", "subscription", companyId, "detail"],
    queryFn: () => loadDetail({ data: { companyId } }),
    retry: false,
  });
  const history = useQuery({
    queryKey: ["platform", "subscription", companyId, "history"],
    queryFn: () => loadHistory({ data: { companyId } }),
    retry: false,
  });
  const [action, setAction] = useState<SubscriptionAction | null>(null);

  if (detail.isError || context.isError) {
    return <QueryErrorState queries={[detail, context]} title="Could not load this subscription" />;
  }
  if (!detail.isSuccess || !context.isSuccess) return <LoadingState rows={6} />;

  const { company, subscription: sub, activeGrant, entitlementOverrides, audit } = detail.data;
  const decisions = detail.data.winningEntitlements as Record<string, Decision>;
  const permissions = context.data.permissions;
  const name = company?.name ?? "Unknown business";
  const actions = availableActions(
    sub
      ? {
          status: sub.status,
          provider: sub.provider,
          providerSubscriptionId: sub.providerSubscriptionId,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        }
      : null,
    !!activeGrant,
    permissions,
  );
  const historyData: SubscriptionHistory | undefined = history.data;
  const plans = historyData?.activePlans ?? [];
  const planName = (code: string | null | undefined) =>
    plans.find((p) => p.code === code)?.name ?? code ?? "—";
  const featureLabel = (key: string) =>
    historyData?.features.find((f) => f.key === key)?.label ?? key.replaceAll("_", " ");

  async function refresh(message: string) {
    setAction(null);
    toast.success(message);
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["platform", "subscription", companyId] }),
      cache.invalidateQueries({ queryKey: ["platform", "subscriptions"] }),
    ]);
  }

  const latestUsage = new Map<string, { quantity: number; periodStart: string }>();
  for (const row of historyData?.usage ?? []) {
    if (!latestUsage.has(row.metric)) latestUsage.set(row.metric, row);
  }
  const decisionRows = Object.entries(decisions).sort(([a], [b]) =>
    featureLabel(a).localeCompare(featureLabel(b)),
  );

  return (
    <RecordWorkspace
      title={name}
      breadcrumbs={[{ label: "Subscriptions", to: "/platform/subscriptions" }, { label: name }]}
      description={
        sub
          ? `${planName(sub.planCode)} · ${sub.billingInterval === "year" ? "Annual" : "Monthly"} · ${providerLabels[sub.provider as keyof typeof providerLabels] ?? sub.provider}`
          : "No subscription record"
      }
      meta={
        sub ? (
          <span className="flex flex-wrap gap-1">
            <StatusBadge status={sub.status} label={statusLabel(sub.status)} />
            {activeGrant ? <StatusBadge status="complimentary" showIcon={false} /> : null}
            {company?.isDemo ? (
              <StatusBadge status="draft" label="Demo company" showIcon={false} />
            ) : null}
          </span>
        ) : undefined
      }
      actions={
        actions.length > 0 ? (
          <>
            {actions.map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={destructiveActions.has(item) ? "outline" : "secondary"}
                className={cn(destructiveActions.has(item) && "text-destructive-ink")}
                disabled={!historyData}
                title={historyData ? undefined : "Loading plans and features…"}
                onClick={() => setAction(item)}
              >
                {actionLabels[item]}
              </Button>
            ))}
          </>
        ) : undefined
      }
      related={
        <dl className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
          <Fact label="Plan and price">
            {sub ? (
              <>
                {planName(sub.planCode)}
                <span className="block text-muted-foreground">
                  {formatPrice(sub.unitAmountMinor, sub.currency, sub.billingInterval)}
                </span>
              </>
            ) : (
              "—"
            )}
          </Fact>
          <Fact
            label={
              sub?.status === "trialing" ? "Trial ends" : sub?.cancelAtPeriodEnd ? "Ends" : "Renews"
            }
          >
            {sub
              ? sub.status === "trialing"
                ? `${formatDay(sub.trialEndsAt)}${relative(sub.trialEndsAt)}`
                : `${formatDay(sub.currentPeriodEnd)}${relative(sub.currentPeriodEnd)}`
              : "—"}
          </Fact>
          <Fact label="Started">{formatDay(sub?.startedAt)}</Fact>
          <Fact label="Complimentary access">
            {activeGrant
              ? `${planName(activeGrant.planCode)} · ${activeGrant.lifetime ? "lifetime" : `until ${formatDay(activeGrant.endsAt)}`}`
              : "None"}
          </Fact>
        </dl>
      }
    >
      {!sub ? (
        <EmptyState
          title="This business has no subscription record"
          description="A subscription record is created when the business starts a trial or subscribes. Complimentary access and trials need that record first."
        />
      ) : null}

      {sub?.cancelAtPeriodEnd ? (
        <div
          role="status"
          className="rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning-ink"
        >
          Cancellation scheduled. Access ends on{" "}
          {formatDay(sub.status === "trialing" ? sub.trialEndsAt : sub.currentPeriodEnd)}.
          {sub.provider === "razorpay"
            ? " Razorpay cancellations cannot be withdrawn."
            : " It can be withdrawn until then."}
        </div>
      ) : null}

      <nav aria-label="Subscription sections" className="flex gap-1 overflow-x-auto border-b">
        {(Object.keys(tabLabels) as SubscriptionDetailTab[]).map((item) => (
          <Link
            key={item}
            to="/platform/subscriptions/$companyId"
            params={{ companyId }}
            search={{ tab: item === "overview" ? undefined : item }}
            aria-current={tab === item ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === item
                ? "border-primary font-semibold text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? (
        <div className="grid gap-6">
          <Panel title="Customer">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label="Business">
                {permissions.includes("businesses.view") && company ? (
                  <Link
                    to="/platform"
                    search={{ section: "businesses", record: company.id }}
                    className="text-primary hover:underline"
                  >
                    {name}
                  </Link>
                ) : (
                  name
                )}
              </Fact>
              <Fact label="Country">{company?.countryCode ?? "Not set"}</Fact>
              <Fact label="Business ID">
                <span className="font-mono text-xs">{company?.id ?? companyId}</span>
              </Fact>
            </dl>
          </Panel>
          {sub ? (
            <Panel title="Lifecycle">
              <dl className="grid gap-4 sm:grid-cols-3">
                <Fact label="Status">{statusLabel(sub.status)}</Fact>
                <Fact label="Billing cycle">
                  {sub.billingInterval === "year" ? "Annual" : "Monthly"}
                </Fact>
                <Fact label="Cancels at period end">{sub.cancelAtPeriodEnd ? "Yes" : "No"}</Fact>
                <Fact label="Trial started">{formatDay(sub.trialStartedAt)}</Fact>
                <Fact label="Trial ends">{formatDay(sub.trialEndsAt)}</Fact>
                <Fact label="Current period ends">{formatDay(sub.currentPeriodEnd)}</Fact>
                <Fact label="Billing provider">
                  {providerLabels[sub.provider as keyof typeof providerLabels] ?? sub.provider}
                </Fact>
                <Fact label="Provider reference">
                  <span className="font-mono text-xs">{sub.providerSubscriptionId ?? "—"}</span>
                </Fact>
                <Fact label="Last updated">{formatInstant(sub.updatedAt)}</Fact>
              </dl>
              {sub.provider !== "none" ? (
                <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                  This subscription is billed by{" "}
                  {providerLabels[sub.provider as keyof typeof providerLabels]}. Renewals and
                  payments follow verified provider webhooks. Staff can cancel it at the period end
                  through the provider. Upgrades and downgrades charge or credit the customer&apos;s
                  payment method, so the customer&apos;s billing admin makes them in Settings →
                  Subscription.
                </p>
              ) : null}
            </Panel>
          ) : null}
          {activeGrant ? (
            <Panel title="Complimentary grant">
              <dl className="grid gap-4 sm:grid-cols-3">
                <Fact label="Plan">{planName(activeGrant.planCode)}</Fact>
                <Fact label="Starts">{formatDay(activeGrant.startsAt)}</Fact>
                <Fact label="Ends">
                  {activeGrant.lifetime ? "Lifetime" : formatDay(activeGrant.endsAt)}
                </Fact>
                <Fact label="Reason">{activeGrant.reason}</Fact>
                {activeGrant.notes ? <Fact label="Notes">{activeGrant.notes}</Fact> : null}
              </dl>
            </Panel>
          ) : null}
        </div>
      ) : null}

      {tab === "entitlements" ? (
        <div className="grid gap-6">
          <Panel
            title="Effective feature access"
            description="Decided by the single server-side entitlement evaluator: kill switches, suspension, industry, customer overrides, add-ons, trial and plan, in that order."
          >
            {decisionRows.length === 0 ? (
              <EmptyState
                compact
                title="No entitlement decisions"
                description="The evaluator returned no features for this business."
              />
            ) : (
              <TableCard>
                <Table aria-label="Effective feature access">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Feature</TableHead>
                      <TableHead>Access</TableHead>
                      <TableHead>Decided by</TableHead>
                      <TableHead className="text-right">Limit</TableHead>
                      <TableHead className="text-right">Latest usage</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {decisionRows.map(([key, decision]) => {
                      const usage = latestUsage.get(key);
                      return (
                        <TableRow key={key}>
                          <TableCell>{featureLabel(key)}</TableCell>
                          <TableCell>
                            <StatusBadge
                              status={decision.allowed ? "active" : "inactive"}
                              label={decision.allowed ? "Included" : "Not included"}
                              showIcon={false}
                            />
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {decision.source
                              ? (sourceLabels[decision.source] ?? decision.source)
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {decision.limit == null ? "No limit" : decision.limit}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {usage ? (
                              <span
                                className={cn(
                                  decision.limit != null &&
                                    usage.quantity > decision.limit &&
                                    "font-semibold text-destructive-ink",
                                )}
                              >
                                {usage.quantity}
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableCard>
            )}
          </Panel>
          <Panel
            title="Customer overrides"
            description="Approved customer-specific grants, revocations and limits."
          >
            {entitlementOverrides.length === 0 ? (
              <p className="text-sm text-muted-foreground">No customer-specific overrides.</p>
            ) : (
              <TableCard>
                <Table aria-label="Customer overrides">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Feature</TableHead>
                      <TableHead>Effect</TableHead>
                      <TableHead className="text-right">Limit</TableHead>
                      <TableHead>Expires</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entitlementOverrides.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{featureLabel(row.featureKey)}</TableCell>
                        <TableCell>
                          {row.effect === "allow" ? "Allow" : "Deny"} ·{" "}
                          {sourceLabels[row.source] ?? row.source}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.limitValue ?? "—"}
                        </TableCell>
                        <TableCell>
                          {row.expiresAt ? formatDay(row.expiresAt) : "No expiry"}
                        </TableCell>
                        <TableCell className="max-w-64 truncate" title={row.reason}>
                          {row.reason}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            )}
          </Panel>
          <Panel
            title="Usage counters"
            description="Metered usage by period, as recorded by the product."
          >
            {history.isError ? (
              <QueryErrorState queries={[history]} title="Could not load usage" />
            ) : !historyData ? (
              <LoadingState rows={2} />
            ) : historyData.usage.length === 0 ? (
              <p className="text-sm text-muted-foreground">No metered usage has been recorded.</p>
            ) : (
              <TableCard>
                <Table aria-label="Usage counters">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Metric</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyData.usage.map((row) => (
                      <TableRow key={`${row.metric}-${row.periodStart}`}>
                        <TableCell>{featureLabel(row.metric)}</TableCell>
                        <TableCell>{formatDay(row.periodStart)}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.quantity}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === "billing" ? (
        history.isError ? (
          <QueryErrorState queries={[history]} title="Could not load payments and invoices" />
        ) : !historyData ? (
          <LoadingState rows={4} />
        ) : !historyData.billingVisible ? (
          <EmptyState
            title="Billing details need billing access"
            description="Your platform role can see this subscription but not its payments or invoices."
          />
        ) : (
          <div className="grid gap-6">
            <Panel
              title="Payments"
              description="Payments recorded from verified Stripe and Razorpay webhooks."
            >
              {(historyData.payments ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No payments recorded.</p>
              ) : (
                <TableCard>
                  <Table aria-label="Payments">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Paid</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="text-right">Refunded</TableHead>
                        <TableHead>Provider</TableHead>
                        <TableHead>Period</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(historyData.payments ?? []).map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="whitespace-nowrap">{formatDay(p.paidAt)}</TableCell>
                          <TableCell>
                            <StatusBadge status={p.status} showIcon={false} />
                            {p.mode === "test" ? (
                              <span className="ml-1 text-xs text-muted-foreground">Test mode</span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(p.amountMinor, p.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {p.refundedMinor > 0 ? formatMoney(p.refundedMinor, p.currency) : "—"}
                          </TableCell>
                          <TableCell>
                            {p.provider === "razorpay" ? "Razorpay" : "Stripe"}
                            <span
                              className="block max-w-40 truncate font-mono text-xs text-muted-foreground"
                              title={p.providerPaymentId}
                            >
                              {p.providerPaymentId}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {p.periodStart
                              ? `${formatDay(p.periodStart)} – ${formatDay(p.periodEnd)}`
                              : "—"}
                            {p.invoiceIssueError ? (
                              <span className="block text-xs text-destructive-ink">
                                Invoice not issued: {p.invoiceIssueError}
                              </span>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableCard>
              )}
            </Panel>
            <Panel title="Invoices">
              {(historyData.invoices ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No invoices issued.</p>
              ) : (
                <TableCard>
                  <Table aria-label="Invoices">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Number</TableHead>
                        <TableHead>Issued</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Tax</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(historyData.invoices ?? []).map((i) => (
                        <TableRow key={i.id}>
                          <TableCell className="font-mono text-xs">{i.invoiceNumber}</TableCell>
                          <TableCell>{formatDay(i.issuedAt)}</TableCell>
                          <TableCell>
                            <StatusBadge status={i.status} showIcon={false} />
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(i.taxMinor, i.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(i.totalMinor, i.currency)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableCard>
              )}
            </Panel>
            <Panel title="Refunds">
              {(historyData.refunds ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No refunds.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-card text-sm">
                  {(historyData.refunds ?? []).map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                    >
                      <span>
                        {formatMoney(r.amountMinor, r.currency)} · {r.reason}
                        <span className="block text-xs text-muted-foreground">
                          Requested {formatDay(r.createdAt)}
                        </span>
                      </span>
                      <StatusBadge status={r.status} showIcon={false} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel
              title="Provider webhook events"
              description="The latest 50 events received for this business."
            >
              {(historyData.providerEvents ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No provider events received.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-card text-sm">
                  {(historyData.providerEvents ?? []).map((e) => (
                    <li
                      key={e.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
                    >
                      <span className="font-mono text-xs">{e.eventType}</span>
                      <span className="text-xs text-muted-foreground">
                        {e.provider} · {formatInstant(e.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )
      ) : null}

      {tab === "history" ? (
        <div className="grid gap-6">
          <Panel
            title="Subscription events"
            description="Lifecycle changes from customers, platform staff, jobs and providers."
          >
            {history.isError ? (
              <QueryErrorState queries={[history]} title="Could not load subscription events" />
            ) : !historyData ? (
              <LoadingState rows={3} />
            ) : historyData.events.length === 0 ? (
              <p className="text-sm text-muted-foreground">No lifecycle events recorded.</p>
            ) : (
              <ol className="space-y-0 border-l pl-4">
                {historyData.events.map((e) => (
                  <li key={e.id} className="relative pb-4 last:pb-0">
                    <span
                      className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                      aria-hidden
                    />
                    <p className="text-sm font-medium">
                      {e.eventType.replaceAll("_", " ")}
                      {e.fromStatus || e.toStatus ? (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          · {statusLabel(e.fromStatus ?? "—")} → {statusLabel(e.toStatus ?? "—")}
                        </span>
                      ) : null}
                      {e.fromPlan || e.toPlan ? (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          · {e.fromPlan ?? "—"} → {e.toPlan ?? "—"}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatInstant(e.occurredAt)} · by {e.source}
                      {e.reason ? ` · ${e.reason}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <Panel
            title="Administrative audit"
            description="Privileged platform actions for this business, with the stated reason."
          >
            {audit.length === 0 ? (
              <p className="text-sm text-muted-foreground">No administrative actions recorded.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-card text-sm">
                {audit.map((a) => (
                  <li key={a.id} className="px-4 py-3">
                    <p className="font-medium">{a.action}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInstant(a.createdAt)} · {a.reason || "No reason recorded"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}

      {action && sub ? (
        <SubscriptionActionDialog
          key={action}
          action={action}
          companyId={companyId}
          companyName={name}
          currentPlanCode={sub.planCode}
          plans={plans}
          features={historyData?.features ?? []}
          paidOverlap={paidProviderOverlap({ status: sub.status, provider: sub.provider })}
          subject={{
            status: sub.status,
            provider: sub.provider,
            providerSubscriptionId: sub.providerSubscriptionId,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            billingInterval: sub.billingInterval,
          }}
          onClose={() => setAction(null)}
          onDone={(result) => void refresh(result.message)}
        />
      ) : null}
    </RecordWorkspace>
  );
}
