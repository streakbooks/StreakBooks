import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { formatMinorAmount } from "@/lib/billing/domain/money";
import { getPlatformBilling } from "@/lib/billing/platform.functions";
import {
  publishPlanVersion,
  rollbackPlanVersion,
  savePlanVersionDraft,
} from "@/lib/billing/platform-mutations.functions";

type Version = { id?: string; plan_code?: string; status?: string; version_no?: number };
type Price = {
  version_id?: string;
  country_code?: string | null;
  currency?: string;
  billing_interval?: string;
  amount_minor?: number;
};
type Pending =
  | { kind: "publish"; versionId: string; label: string }
  | { kind: "rollback"; planCode: string; label: string };

const selectClass = "mt-1 flex h-9 w-full rounded-md border bg-transparent px-2";

/**
 * Plan versions and their base prices. Publishing and rolling back change what
 * new subscribers pay, so both need a stated reason and an explicit confirmation.
 */
export function PlanVersionsAdmin({ canEdit, isOwner }: { canEdit: boolean; isOwner: boolean }) {
  const load = useServerFn(getPlatformBilling);
  const saveDraft = useServerFn(savePlanVersionDraft);
  const publish = useServerFn(publishPlanVersion);
  const rollback = useServerFn(rollbackPlanVersion);
  const query = useQuery({ queryKey: ["platform-billing"], queryFn: () => load(), retry: false });
  const [planCode, setPlanCode] = useState("growth");
  const [currency, setCurrency] = useState("USD");
  const [interval, setInterval] = useState("month");
  const [amount, setAmount] = useState("");
  const [draftReason, setDraftReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [acting, setActing] = useState(false);

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load plan versions" />;
  }
  if (!query.isSuccess) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading plan versions…
      </p>
    );
  }

  const versions = (Array.isArray(query.data.versions) ? query.data.versions : []) as Version[];
  const prices = (Array.isArray(query.data.prices) ? query.data.prices : []) as Price[];
  const priceSummary = (versionId: string | undefined) =>
    prices
      .filter((price) => price.version_id === versionId)
      .map(
        (price) =>
          `${price.country_code ?? "Base"} ${formatMinorAmount(
            BigInt(price.amount_minor ?? 0),
            price.currency ?? "USD",
          )}/${price.billing_interval === "year" ? "yr" : "mo"}`,
      )
      .join(" · ");

  async function confirmAction() {
    if (!pending) return;
    if (actionReason.trim().length < 3) {
      toast.error("Enter a reason of at least 3 characters.");
      return;
    }
    setActing(true);
    try {
      if (pending.kind === "publish") {
        await publish({ data: { versionId: pending.versionId, reason: actionReason.trim() } });
        toast.success("Published. Existing subscribers stay on their current price.");
      } else {
        await rollback({ data: { planCode: pending.planCode, reason: actionReason.trim() } });
        toast.success("The previous version is published again.");
      }
      setPending(null);
      setActionReason("");
      void query.refetch();
    } catch (error) {
      toast.error(friendlyAuthError(error));
    } finally {
      setActing(false);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="plan-versions-heading">
      <header className="space-y-1">
        <h2 id="plan-versions-heading" className="text-xl font-semibold">
          Plan versions
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          A published version applies to new subscribers. Existing subscribers keep their current
          version until they are migrated. Publishing asks for an active multi-factor authentication
          session.
        </p>
      </header>

      {canEdit ? (
        <form
          className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2"
          aria-label="Save a plan version draft"
          onSubmit={(event) => {
            event.preventDefault();
            if (!/^\d+$/.test(amount)) {
              toast.error("Enter the amount as a whole number of minor units.");
              return;
            }
            setSaving(true);
            saveDraft({
              data: {
                planCode,
                currency,
                interval,
                amountMinor: Number(amount),
                reason: draftReason,
              },
            })
              .then((result) => {
                toast.success(
                  result.marginWarning
                    ? `Saved as ${result.status}. ${result.marginWarning}`
                    : `Saved as ${result.status}.`,
                );
                setAmount("");
                setDraftReason("");
                void query.refetch();
              })
              .catch((error: unknown) => toast.error(friendlyAuthError(error)))
              .finally(() => setSaving(false));
          }}
        >
          <h3 className="font-medium sm:col-span-2">New draft price</h3>
          <label className="text-sm">
            Plan
            <select
              className={selectClass}
              value={planCode}
              onChange={(event) => setPlanCode(event.target.value)}
            >
              <option value="starter">Starter</option>
              <option value="growth">Growth</option>
              <option value="practice">Practice</option>
            </select>
          </label>
          <label className="text-sm">
            Currency
            <select
              className={selectClass}
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            >
              {/* lookup-fixed-enum: Short schema or presentation enumeration, not selectable business records. */}
              {["USD", "GBP", "AUD", "NZD", "INR"].map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Interval
            <select
              className={selectClass}
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
            >
              <option value="month">Monthly</option>
              <option value="year">Yearly</option>
            </select>
          </label>
          <label className="text-sm">
            Amount in minor units
            <Input
              className="mt-1"
              type="text"
              inputMode="numeric"
              pattern="[0-9]+"
              required
              placeholder="e.g. 3000 for 30.00"
              value={amount}
              onChange={(event) => setAmount(event.target.value.trim())}
            />
          </label>
          <label className="text-sm sm:col-span-2">
            Reason
            <Input
              className="mt-1"
              required
              minLength={3}
              value={draftReason}
              onChange={(event) => setDraftReason(event.target.value)}
            />
          </label>
          <Button type="submit" className="sm:col-span-2 sm:w-fit" disabled={saving}>
            {saving ? "Saving…" : "Save draft"}
          </Button>
        </form>
      ) : null}

      {versions.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No plan versions have been saved yet.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card text-sm">
          {versions.map((version) => {
            const label = `${version.plan_code} version ${version.version_no}`;
            return (
              <li
                key={version.id ?? `${version.plan_code}-${version.version_no}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <span>
                  <span className="font-medium">{label}</span> · {version.status}
                  {priceSummary(version.id) ? (
                    <span className="block text-xs text-muted-foreground">
                      {priceSummary(version.id)}
                    </span>
                  ) : null}
                </span>
                <span className="flex gap-2">
                  {isOwner &&
                  version.id &&
                  (version.status === "draft" || version.status === "review") ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setPending({ kind: "publish", versionId: version.id ?? "", label })
                      }
                    >
                      Publish
                    </Button>
                  ) : null}
                  {isOwner && version.plan_code && version.status === "published" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setPending({ kind: "rollback", planCode: version.plan_code ?? "", label })
                      }
                    >
                      Roll back
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPending(null);
            setActionReason("");
          }
        }}
        title={
          pending?.kind === "rollback"
            ? `Roll back ${pending.label}?`
            : `Publish ${pending?.label ?? ""}?`
        }
        description={
          pending?.kind === "rollback"
            ? "The previous version becomes the price for new subscribers. Existing subscribers are not changed."
            : "This version becomes the price for new subscribers. Existing subscribers keep their current price."
        }
        confirmLabel={pending?.kind === "rollback" ? "Roll back" : "Publish"}
        tone={pending?.kind === "rollback" ? "destructive" : "default"}
        pending={acting}
        onConfirm={confirmAction}
      >
        <label className="text-sm">
          Reason (recorded in the audit log)
          <Input
            className="mt-1"
            value={actionReason}
            minLength={3}
            onChange={(event) => setActionReason(event.target.value)}
          />
        </label>
      </ConfirmDialog>
    </section>
  );
}
