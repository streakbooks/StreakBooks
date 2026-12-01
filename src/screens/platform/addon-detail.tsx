import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Fact, FactGrid, Panel, Pill, RecordTabs } from "@/components/platform/admin-ui";
import { AddonFormDialog } from "@/components/platform/catalogue/AddonFormDialog";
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
  addonActionLabels,
  addonStatusBadge,
  addonStatusLabels,
  assignmentStatusBadge,
  assignmentStatusLabels,
  describeAddonEffect,
  type AddonDetailTab,
} from "@/lib/platform/addons";
import { getAddonCatalogue } from "@/lib/platform/addons.functions";
import { formatDay, formatInstant, formatMoney } from "@/lib/platform/subscription-format";

const tabLabels: Record<AddonDetailTab, string> = {
  overview: "Overview",
  customers: "Businesses",
  history: "History",
};

export function PlatformAddonDetailScreen({
  addonCode,
  tab,
}: {
  addonCode: string;
  tab: AddonDetailTab;
}) {
  const cache = useQueryClient();
  const load = useServerFn(getAddonCatalogue);
  const catalogue = useQuery({
    queryKey: ["platform", "addon-catalogue"],
    queryFn: () => load(),
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const labels = useMemo(
    () => new Map((catalogue.data?.features ?? []).map((f) => [f.key, f.label])),
    [catalogue.data],
  );

  if (catalogue.isError) {
    return <QueryErrorState queries={[catalogue]} title="Could not load this add-on" />;
  }
  const data = catalogue.data;
  if (!data) return <LoadingState rows={6} />;
  const addon = data.addons.find((a) => a.code === addonCode);
  if (!addon) {
    return (
      <EmptyState
        title="Add-on not found"
        description="Return to Add-ons and choose one."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/addons">Back to add-ons</Link>
          </Button>
        }
      />
    );
  }
  const assignmentIds = new Set(addon.assignments.map((a) => a.id));
  const history = data.history.filter(
    (h) => h.entityId === addon.code || assignmentIds.has(h.entityId),
  );
  const effects = describeAddonEffect(addon.features, labels, addon.unitLabel);
  const planName = (code: string) => data.plans.find((p) => p.code === code)?.name ?? code;
  const industryName = (code: string) => data.industries.find((i) => i.code === code)?.name ?? code;

  return (
    <RecordWorkspace
      title={addon.name}
      breadcrumbs={[{ label: "Add-ons", to: "/platform/addons" }, { label: addon.name }]}
      {...(addon.description ? { description: addon.description } : {})}
      meta={
        <StatusBadge
          status={addonStatusBadge[addon.status]}
          label={addonStatusLabels[addon.status]}
        />
      }
      actions={
        data.canManage ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit add-on
          </Button>
        ) : undefined
      }
      related={
        <FactGrid>
          <Fact label={`Monthly per ${addon.unitLabel}`}>
            {formatMoney(addon.monthlyAmountMinor, addon.currency)}
          </Fact>
          <Fact label={`Yearly per ${addon.unitLabel}`}>
            {addon.yearlyAmountMinor != null
              ? formatMoney(addon.yearlyAmountMinor, addon.currency)
              : "—"}
          </Fact>
          <Fact label="Maximum per business">{addon.maxQuantity}</Fact>
          <Fact label="Businesses with it now">{addon.activeAssignments}</Fact>
        </FactGrid>
      }
    >
      {addon.status === "active" ? null : (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
          {addon.status === "draft"
            ? "This add-on is a draft. It cannot be assigned until it is put on sale."
            : "This add-on is retired. Businesses that have it keep it; it cannot be assigned again."}
        </p>
      )}

      <RecordTabs label="Add-on sections">
        {(Object.keys(tabLabels) as AddonDetailTab[]).map((item) => (
          <Link
            key={item}
            to="/platform/addons/$addonCode"
            params={{ addonCode: addon.code }}
            search={{ tab: item === "overview" ? undefined : item }}
            aria-current={tab === item ? "page" : undefined}
            className={recordTabClass(tab === item)}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </RecordTabs>

      {tab === "overview" ? (
        <div className="grid gap-6">
          <Panel
            title="What it unlocks"
            description="Decided by the entitlement engine. Kill switches, suspensions, industry exclusions and staff overrides still win over an add-on."
          >
            {effects.length === 0 ? (
              <Pill tone="warning">Unlocks nothing yet</Pill>
            ) : (
              <ul className="grid gap-1 text-sm">
                {effects.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Who can have it">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label="Compatible plans">
                {addon.compatiblePlans.length === 0
                  ? "Every plan"
                  : addon.compatiblePlans.map(planName).join(", ")}
              </Fact>
              <Fact label="Eligible industries">
                {addon.eligibleIndustries.length === 0
                  ? "Every industry"
                  : addon.eligibleIndustries.map(industryName).join(", ")}
              </Fact>
              <Fact label="Code">
                <span className="font-mono text-xs">{addon.code}</span>
              </Fact>
              <Fact label="Last changed">{formatInstant(addon.updatedAt)}</Fact>
            </dl>
          </Panel>
          <Panel title="How it is sold">
            <p className="max-w-3xl text-sm text-muted-foreground">
              Staff assign add-ons from a business&apos;s subscription page, with a quantity, an
              optional end date and a reason. Customer checkout for add-ons is not available yet, so
              no customer is charged automatically for an assignment.
            </p>
          </Panel>
        </div>
      ) : null}

      {tab === "customers" ? (
        <Panel
          title="Businesses"
          description="The most recent 100 assignments, including ended ones. Manage an assignment from the business's subscription page."
        >
          {addon.assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No business has had this add-on yet.</p>
          ) : (
            <TableCard>
              <Table aria-label="Add-on assignments">
                <TableHeader>
                  <TableRow>
                    <TableHead>Business</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead>Starts</TableHead>
                    <TableHead>Ends</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {addon.assignments.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <Link
                          to="/platform/subscriptions/$companyId"
                          params={{ companyId: a.companyId }}
                          search={{ tab: "addons" }}
                          className="font-medium hover:text-primary hover:underline"
                        >
                          {a.companyName}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={assignmentStatusBadge[a.status]}
                          label={assignmentStatusLabels[a.status]}
                        />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{a.quantity}</TableCell>
                      <TableCell>{formatDay(a.startsAt)}</TableCell>
                      <TableCell>{a.endsAt ? formatDay(a.endsAt) : "No end date"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
      ) : null}

      {tab === "history" ? (
        <Panel
          title="Change history"
          description="Add-on changes and assignments, with who made them and why."
        >
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes recorded.</p>
          ) : (
            <ol className="space-y-0 border-l pl-4">
              {history.map((entry) => (
                <li key={entry.id} className="relative pb-4 last:pb-0">
                  <span
                    className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                    aria-hidden
                  />
                  <p className="text-sm font-medium">
                    {addonActionLabels[entry.action] ?? entry.action}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatInstant(entry.at)} · {entry.actor ?? "Unknown user"} · {entry.reason}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      ) : null}

      {editing ? (
        <AddonFormDialog
          addon={addon}
          catalogue={data}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            toast.success("Add-on saved.");
            await cache.invalidateQueries({ queryKey: ["platform", "addon-catalogue"] });
          }}
        />
      ) : null}
    </RecordWorkspace>
  );
}
