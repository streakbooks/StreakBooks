import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Panel } from "@/components/platform/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  assignmentBlocker,
  assignmentStatusBadge,
  assignmentStatusLabels,
  endOfDayIso,
  type CompanyAddon,
} from "@/lib/platform/addons";
import {
  assignAddon,
  cancelAddonAssignment,
  getCompanyAddons,
  updateAddonAssignment,
} from "@/lib/platform/addons.functions";
import { formatDay, formatMoney } from "@/lib/platform/subscription-format";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Pending =
  | { kind: "assign" }
  | { kind: "change"; assignment: CompanyAddon }
  | { kind: "cancel"; assignment: CompanyAddon };

/**
 * A business's add-ons on its subscription page. Staff assign, resize or end an add-on with a
 * reason; the database re-checks plan, industry, quantity and dependencies, and the entitlement
 * evaluator picks the change up immediately. No payment is taken here.
 */
export function CompanyAddonsPanel({
  companyId,
  companyName,
  canView,
}: {
  companyId: string;
  companyName: string;
  canView: boolean;
}) {
  const cache = useQueryClient();
  const load = useServerFn(getCompanyAddons);
  const assign = useServerFn(assignAddon);
  const change = useServerFn(updateAddonAssignment);
  const cancel = useServerFn(cancelAddonAssignment);
  const addons = useQuery({
    queryKey: ["platform", "subscription", companyId, "addons"],
    queryFn: () => load({ data: { companyId } }),
    enabled: canView,
    retry: false,
  });
  const [pending, setPending] = useState<Pending | null>(null);
  const [code, setCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [endsOn, setEndsOn] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canView) {
    return (
      <EmptyState
        compact
        title="Add-ons are not available to your role"
        description="Ask a platform owner for subscription access."
      />
    );
  }
  if (addons.isError) {
    return <QueryErrorState queries={[addons]} title="Could not load add-ons" />;
  }
  const data = addons.data;
  if (!data) return <LoadingState rows={3} />;
  const business = data.business ?? { planCode: null, industryCode: null };
  const selected = data.available.find((a) => a.code === code);
  const blocker = selected
    ? assignmentBlocker(selected, business, data.assignments, selected.code)
    : null;

  function open(next: Pending) {
    setError(null);
    setReason("");
    if (next.kind === "assign") {
      setCode("");
      setQuantity("1");
      setEndsOn("");
    } else if (next.kind === "change") {
      setQuantity(String(next.assignment.quantity));
      setEndsOn(next.assignment.endsAt ? next.assignment.endsAt.slice(0, 10) : "");
    }
    setPending(next);
  }

  async function confirm() {
    if (!pending) return;
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    const qty = /^\d+$/.test(quantity.trim()) ? Number(quantity.trim()) : 0;
    const endsAt = endsOn ? endOfDayIso(endsOn) : null;
    if (pending.kind !== "cancel") {
      if (qty < 1) {
        setError("Enter a quantity of 1 or more.");
        return;
      }
      if (endsOn && !endsAt) {
        setError("Choose a valid end date or leave it empty.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === "assign") {
        if (!selected) {
          setError("Choose an add-on.");
          setBusy(false);
          return;
        }
        if (blocker) {
          setError(blocker);
          setBusy(false);
          return;
        }
        await assign({
          data: {
            companyId,
            addonCode: selected.code,
            quantity: qty,
            startsAt: null,
            endsAt,
            reason: reason.trim(),
          },
        });
        toast.success(`${selected.name} added. Access changes apply immediately.`);
      } else if (pending.kind === "change") {
        await change({
          data: { id: pending.assignment.id, quantity: qty, endsAt, reason: reason.trim() },
        });
        toast.success("Add-on updated.");
      } else {
        await cancel({ data: { id: pending.assignment.id, reason: reason.trim() } });
        toast.success(`${pending.assignment.name} ended. Its access is removed now.`);
      }
      setPending(null);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["platform", "subscription", companyId] }),
        cache.invalidateQueries({ queryKey: ["platform", "addon-catalogue"] }),
      ]);
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  const live = (a: CompanyAddon) => a.status === "active" || a.status === "scheduled";

  return (
    <Panel
      title="Add-ons"
      description="Extras on top of the plan. Kill switches, suspension and industry rules still override an add-on. Assigning here does not charge the customer."
      actions={
        data.canManage ? (
          <Button
            type="button"
            size="sm"
            disabled={data.available.length === 0}
            title={data.available.length === 0 ? "No add-on is on sale" : undefined}
            onClick={() => open({ kind: "assign" })}
          >
            Add an add-on
          </Button>
        ) : undefined
      }
    >
      {data.assignments.length === 0 ? (
        <EmptyState
          compact
          title="No add-ons"
          description={`${companyName} has never had an add-on.`}
        />
      ) : (
        <TableCard>
          <Table aria-label="Business add-ons">
            <TableHeader>
              <TableRow>
                <TableHead>Add-on</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead>Period</TableHead>
                <TableHead>Reason</TableHead>
                {data.canManage ? <TableHead className="sr-only">Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.assignments.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link
                      to="/platform/addons/$addonCode"
                      params={{ addonCode: a.addonCode }}
                      className="font-medium hover:text-primary hover:underline"
                    >
                      {a.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {formatMoney(a.monthlyAmountMinor, a.currency)} per {a.unitLabel} / month
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={assignmentStatusBadge[a.status]}
                      label={assignmentStatusLabels[a.status]}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a.quantity}</TableCell>
                  <TableCell className="text-sm">
                    {formatDay(a.startsAt)} –{" "}
                    {a.cancelledAt
                      ? formatDay(a.cancelledAt)
                      : a.endsAt
                        ? formatDay(a.endsAt)
                        : "no end date"}
                    {a.cancelledAt ? (
                      <span className="block text-xs text-muted-foreground">
                        Ended early on {formatDay(a.cancelledAt)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-64 text-sm text-muted-foreground">
                    {a.reason ?? "—"}
                  </TableCell>
                  {data.canManage ? (
                    <TableCell className="text-right">
                      {live(a) ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => open({ kind: "change", assignment: a })}
                          >
                            Change
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            onClick={() => open({ kind: "cancel", assignment: a })}
                          >
                            End now
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}

      {pending ? (
        <ConfirmDialog
          open
          onOpenChange={(v) => {
            if (!v) setPending(null);
          }}
          title={
            pending.kind === "assign"
              ? `Add an add-on to ${companyName}`
              : pending.kind === "change"
                ? `Change ${pending.assignment.name}`
                : `End ${pending.assignment.name} now?`
          }
          description={
            pending.kind === "cancel"
              ? "The business loses the add-on's features and extra limits immediately. The history is kept."
              : "The change applies to access immediately. No payment is taken."
          }
          confirmLabel={
            pending.kind === "assign" ? "Add" : pending.kind === "change" ? "Save" : "End now"
          }
          tone={pending.kind === "cancel" ? "destructive" : "default"}
          pending={busy}
          onConfirm={confirm}
        >
          <div className="grid gap-3 text-sm">
            {pending.kind === "assign" ? (
              <label>
                Add-on
                <select
                  className={fieldClass}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                >
                  <option value="">Choose an add-on…</option>
                  {/* lookup-fixed-enum: add-ons on sale from platform_company_addons. */}
                  {data.available.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.name} ({formatMoney(a.monthlyAmountMinor, a.currency)} per {a.unitLabel})
                    </option>
                  ))}
                </select>
                {blocker ? (
                  <span className="mt-1 block text-xs text-destructive-ink">{blocker}</span>
                ) : null}
              </label>
            ) : null}
            {pending.kind !== "cancel" ? (
              <div className="grid grid-cols-2 gap-3">
                <label>
                  Quantity
                  <Input
                    className="mt-1"
                    inputMode="numeric"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                  {selected || pending.kind === "change" ? (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Up to{" "}
                      {pending.kind === "change"
                        ? (data.available.find((x) => x.code === pending.assignment.addonCode)
                            ?.maxQuantity ?? "the add-on's maximum")
                        : selected?.maxQuantity}
                    </span>
                  ) : null}
                </label>
                <label>
                  Ends on (optional)
                  <Input
                    className="mt-1"
                    type="date"
                    value={endsOn}
                    onChange={(event) => setEndsOn(event.target.value)}
                  />
                </label>
              </div>
            ) : null}
            <label>
              Reason (recorded in the audit log)
              <Input
                className="mt-1"
                value={reason}
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            {error ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive-soft p-2 text-destructive-ink"
              >
                {error}
              </p>
            ) : null}
          </div>
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}
