import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Fact, FactGrid, Panel, Pill, RecordTabs } from "@/components/platform/admin-ui";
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
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
import {
  customerStatusBadge,
  customerStatusLabels,
  type CustomerProfile,
  type CustomerTab,
} from "@/lib/platform/customers";
import { getCustomerProfile } from "@/lib/platform/customers.functions";
import { statusLabel } from "@/lib/platform/subscriptions";
import { formatDay, formatInstant, formatMoney } from "@/lib/platform/subscription-format";

const tabLabels: Record<CustomerTab, string> = {
  overview: "Overview",
  team: "Users and roles",
  usage: "Usage",
  support: "Support",
  activity: "Activity and audit",
};
const eventLabels: Record<string, string> = {
  created: "Subscription created",
  status_changed: "Status changed",
  plan_changed: "Plan changed",
  trial_started: "Trial started",
  trial_expired: "Trial expired",
  activated: "Paid subscription activated",
  renewed: "Renewed",
  payment_failed: "Payment failed",
  cancelled: "Cancelled",
};

function Withheld({ what }: { what: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      Your platform role does not include {what}. Ask a platform owner if you need it.
    </p>
  );
}

/** One organisation: facts, team, subscription, usage, support and administrative history. */
export function PlatformCustomerDetailScreen({
  companyId,
  tab,
}: {
  companyId: string;
  tab: CustomerTab;
}) {
  const load = useServerFn(getCustomerProfile);
  const query = useQuery({
    queryKey: ["platform", "customer", companyId],
    queryFn: () => load({ data: { companyId } }),
    retry: false,
  });
  if (query.isError) {
    const notFound = /Unknown business/i.test(String(query.error?.message ?? ""));
    return notFound ? (
      <EmptyState
        title="Organisation not found"
        description="Return to Organisations and choose one."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/customers">Back to organisations</Link>
          </Button>
        }
      />
    ) : (
      <QueryErrorState queries={[query]} title="Could not load this organisation" />
    );
  }
  const data = query.data;
  if (!data) return <LoadingState rows={6} />;
  const { company, subscription: sub } = data;
  const status = company.isDemo ? "demo" : company.status;

  return (
    <RecordWorkspace
      title={company.name}
      breadcrumbs={[{ label: "Organisations", to: "/platform/customers" }, { label: company.name }]}
      meta={
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={customerStatusBadge[status]} label={customerStatusLabels[status]} />
          {sub ? <Pill>{statusLabel(sub.status)}</Pill> : null}
        </span>
      }
      actions={
        data.permissions.subscriptions ? (
          <Button asChild size="sm" variant="secondary">
            <Link to="/platform/subscriptions/$companyId" params={{ companyId: company.id }}>
              Open subscription
            </Link>
          </Button>
        ) : undefined
      }
      related={
        <FactGrid>
          <Fact label="Industry">{company.industryName ?? "Not set"}</Fact>
          <Fact label="Country and currency">
            {company.countryCode} · {company.baseCurrency}
          </Fact>
          <Fact label="Plan">
            {sub
              ? `${sub.planName ?? sub.planCode} · ${sub.interval === "year" ? "yearly" : "monthly"}`
              : "No subscription"}
          </Fact>
          <Fact label="Users">{data.members.filter((m) => m.status === "active").length}</Fact>
        </FactGrid>
      }
    >
      <RecordTabs label="Organisation sections">
        {(Object.keys(tabLabels) as CustomerTab[]).map((item) => (
          <Link
            key={item}
            to="/platform/customers/$companyId"
            params={{ companyId: company.id }}
            search={{ tab: item === "overview" ? undefined : item }}
            aria-current={tab === item ? "page" : undefined}
            className={recordTabClass(tab === item)}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </RecordTabs>

      {tab === "overview" ? <Overview data={data} /> : null}

      {tab === "team" ? (
        <Panel
          title="Users and roles"
          description="Members of this organisation and their role. Sign-in and MFA details need the users permission."
        >
          {data.members.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members.</p>
          ) : (
            <TableCard>
              <Table aria-label="Members">
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>MFA</TableHead>
                    <TableHead>Last sign-in</TableHead>
                    <TableHead>Joined</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.members.map((m) => (
                    <TableRow key={m.userId}>
                      <TableCell>
                        <span className="font-medium">{m.name || "Unnamed user"}</span>
                        {m.email ? (
                          <span className="block text-xs text-muted-foreground">{m.email}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="capitalize">{m.role.replaceAll("_", " ")}</TableCell>
                      <TableCell>
                        <StatusBadge status={m.status} />
                      </TableCell>
                      <TableCell>{m.mfa == null ? "—" : m.mfa ? "On" : "Off"}</TableCell>
                      <TableCell>
                        {m.lastSignInAt ? formatDay(m.lastSignInAt) : m.email ? "Never" : "—"}
                      </TableCell>
                      <TableCell>{formatDay(m.joinedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
      ) : null}

      {tab === "usage" ? (
        <Panel
          title="Usage"
          description="Metered usage recorded for this month and the two before it. Limits and effective access are on the subscription's Entitlements tab."
          actions={
            data.permissions.subscriptions ? (
              <Button asChild size="sm" variant="outline">
                <Link
                  to="/platform/subscriptions/$companyId"
                  params={{ companyId: company.id }}
                  search={{ tab: "entitlements" }}
                >
                  View entitlements and limits
                </Link>
              </Button>
            ) : undefined
          }
        >
          {data.usage.length === 0 ? (
            <p className="text-sm text-muted-foreground">No metered usage recorded.</p>
          ) : (
            <TableCard>
              <Table aria-label="Usage">
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead>Metric</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.usage.map((u) => (
                    <TableRow key={`${u.periodStart}-${u.metric}`}>
                      <TableCell>{formatDay(u.periodStart)}</TableCell>
                      <TableCell>{u.label}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {u.quantity.toLocaleString("en-GB")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
      ) : null}

      {tab === "support" ? (
        data.supportCases === null ? (
          <Withheld what="support access" />
        ) : (
          <div className="grid gap-6">
            <Panel
              title="Service cases"
              actions={
                <Button asChild size="sm" variant="outline">
                  <Link to="/platform/operations" search={{ module: "cases", company: company.id }}>
                    Manage cases
                  </Link>
                </Button>
              }
            >
              {data.supportCases.length === 0 ? (
                <p className="text-sm text-muted-foreground">No service cases.</p>
              ) : (
                <ul className="grid gap-2 text-sm" aria-label="Service cases">
                  {data.supportCases.map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                    >
                      <span>
                        <span className="font-medium">{c.subject}</span>
                        <span className="block text-xs text-muted-foreground">
                          Opened {formatInstant(c.createdAt)} by {c.openedByName ?? "staff"}
                        </span>
                      </span>
                      <StatusBadge
                        status={c.status === "open" ? "pending" : "completed"}
                        label={c.status === "open" ? "Open" : "Closed"}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel
              title="Support access grants"
              description="Temporary access staff used to help this organisation (up to 4 hours each)."
            >
              {(data.supportGrants ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No support access has been granted.</p>
              ) : (
                <ul className="grid gap-2 text-sm" aria-label="Support access grants">
                  {(data.supportGrants ?? []).map((g) => (
                    <li key={g.id} className="rounded-lg border p-3">
                      <span className="font-medium">{g.userName ?? "Staff member"}</span>{" "}
                      {g.active ? <Pill tone="warning">Active</Pill> : null}
                      <span className="block text-xs text-muted-foreground">
                        {formatInstant(g.createdAt)} → {formatInstant(g.revokedAt ?? g.expiresAt)}
                        {g.revokedAt ? " (revoked)" : ""} · {g.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )
      ) : null}

      {tab === "activity" ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Subscription activity" description="Latest 50 subscription events.">
            {data.activity.length === 0 ? (
              <p className="text-sm text-muted-foreground">No subscription events.</p>
            ) : (
              <ol className="space-y-0 border-l pl-4" aria-label="Subscription activity">
                {data.activity.map((e, i) => (
                  <li key={`${e.at}-${i}`} className="relative pb-3 last:pb-0">
                    <span
                      className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                      aria-hidden
                    />
                    <p className="text-sm font-medium">{eventLabels[e.type] ?? e.type}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInstant(e.at)} · {e.source}
                      {e.toStatus ? ` · ${statusLabel(e.toStatus)}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <Panel
            title="Administrative audit"
            description="Platform staff actions on this organisation."
          >
            {data.audit.length === 0 ? (
              <p className="text-sm text-muted-foreground">No staff actions recorded.</p>
            ) : (
              <ol className="space-y-0 border-l pl-4" aria-label="Administrative audit">
                {data.audit.map((a) => (
                  <li key={a.id} className="relative pb-3 last:pb-0">
                    <span
                      className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                      aria-hidden
                    />
                    <p className="text-sm font-medium">{a.action}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInstant(a.at)} · {a.actor ?? "System"} · {a.reason}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      ) : null}
    </RecordWorkspace>
  );
}

function Overview({ data }: { data: CustomerProfile }) {
  const { company, subscription: sub } = data;
  return (
    <div className="grid gap-6">
      <Panel title="Organisation">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Fact label="Organisation id">
            <span className="font-mono text-xs">{company.id}</span>
          </Fact>
          <Fact label="Created">
            {formatDay(company.createdAt)}
            {company.createdByName ? ` by ${company.createdByName}` : ""}
          </Fact>
          <Fact label="Status">
            {company.isDemo ? "Demo organisation" : customerStatusLabels[company.status]}
          </Fact>
        </dl>
      </Panel>
      <Panel title="Subscription">
        {!sub ? (
          <p className="text-sm text-muted-foreground">No subscription is recorded.</p>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-3">
            <Fact label="Plan">{sub.planName ?? sub.planCode}</Fact>
            <Fact label="Status">
              {statusLabel(sub.status)}
              {sub.cancelAtPeriodEnd ? " · cancels at period end" : ""}
            </Fact>
            <Fact label="Payment provider">
              {sub.provider === "none" ? "None (no card)" : sub.provider}
            </Fact>
            <Fact label="Price">
              {data.permissions.billing
                ? sub.amountMinor != null
                  ? `${formatMoney(sub.amountMinor, sub.currency)} per ${sub.interval === "year" ? "year" : "month"}`
                  : "—"
                : "Hidden (needs billing access)"}
            </Fact>
            <Fact label={sub.status === "trialing" ? "Trial ends" : "Renews"}>
              {formatDay(sub.status === "trialing" ? sub.trialEndsAt : sub.renewsAt)}
            </Fact>
            <Fact label="Add-ons and offers">
              {sub.activeAddons} active add-on{sub.activeAddons === 1 ? "" : "s"}
              {sub.openOffer ? ` · offer ${sub.openOffer}` : ""}
            </Fact>
          </dl>
        )}
      </Panel>
    </div>
  );
}
