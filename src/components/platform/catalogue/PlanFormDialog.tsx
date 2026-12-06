import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  liveVersion,
  parseMajorToMinor,
  yearlyPriceHint,
  yearlyPriceProblem,
  planCreateInput,
  planEditInput,
  type CataloguePlan,
} from "@/lib/platform/plan-catalogue";
import { createPlan, updatePlan } from "@/lib/platform/plan-catalogue.functions";
import { suggestCatalogueCode } from "@/lib/platform/product-catalogue";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const legendClass = "mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

/**
 * Create a plan (hidden until a version is published) or edit its catalogue settings. Prices and
 * features change only through new versions, so they are entered here only when creating.
 */
export function PlanFormDialog({
  plan,
  templates,
  onClose,
  onSaved,
}: {
  plan: CataloguePlan | null;
  templates: CataloguePlan[];
  onClose: () => void;
  onSaved: (code: string, created: boolean) => void | Promise<void>;
}) {
  const create = useServerFn(createPlan);
  const update = useServerFn(updatePlan);
  const [name, setName] = useState(plan?.name ?? "");
  const [code, setCode] = useState(plan?.code ?? "");
  const [codeEdited, setCodeEdited] = useState(false);
  const [summary, setSummary] = useState(plan?.summary ?? "");
  const [audience, setAudience] = useState(plan?.audience ?? "");
  const [rank, setRank] = useState(String(plan?.rank ?? 10));
  const [sortOrder, setSortOrder] = useState(String(plan?.sortOrder ?? 100));
  const [trialEnabled, setTrialEnabled] = useState(plan?.trialEnabled ?? true);
  const [trialDays, setTrialDays] = useState(String(plan?.trialDays ?? 14));
  const [isPublic, setIsPublic] = useState(plan?.isPublic ?? false);
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  const [monthly, setMonthly] = useState("");
  const [yearly, setYearly] = useState("");
  const yearlyHint = yearly.trim()
    ? yearlyPriceHint(parseMajorToMinor(monthly), parseMajorToMinor(yearly))
    : null;
  const [template, setTemplate] = useState(templates[0]?.code ?? "");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const published = plan ? !!liveVersion(plan) : false;
  const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : -1);

  async function submit() {
    const common = {
      code: plan ? plan.code : code,
      name,
      summary,
      audience,
      rank: whole(rank),
      sortOrder: whole(sortOrder),
      trialEnabled,
      trialDays: whole(trialDays),
      reason,
    };
    setError(null);
    if (plan) {
      const parsed = planEditInput.safeParse({ ...common, isPublic, isActive });
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? "Check the form.");
        return;
      }
      setPending(true);
      try {
        await update({ data: parsed.data });
        await onSaved(plan.code, false);
      } catch (failure) {
        setError(friendlyAuthError(failure));
      } finally {
        setPending(false);
      }
      return;
    }
    const monthlyMinor = parseMajorToMinor(monthly);
    const yearlyMinor = yearly.trim() ? parseMajorToMinor(yearly) : null;
    if (monthlyMinor == null || monthlyMinor < 1) {
      setError("Enter the monthly USD price, for example 29 or 29.50.");
      return;
    }
    if (yearly.trim() && (yearlyMinor == null || yearlyMinor < 1)) {
      setError("Enter the yearly USD price, for example 290, or leave it empty.");
      return;
    }
    const yearlyIssue = yearlyPriceProblem(monthlyMinor, yearlyMinor);
    if (yearlyIssue) {
      setError(yearlyIssue);
      return;
    }
    const parsed = planCreateInput.safeParse({
      ...common,
      monthlyUsdMinor: monthlyMinor,
      yearlyUsdMinor: yearlyMinor,
      templatePlan: template || null,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form.");
      return;
    }
    setPending(true);
    try {
      const result = await create({ data: parsed.data });
      await onSaved(result.code, true);
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{plan ? `Edit ${plan.name}` : "New plan"}</DialogTitle>
          <DialogDescription>
            {plan
              ? "Catalogue settings apply now. Customer-facing text also goes into the open draft, so the next published version shows it."
              : "The plan starts hidden with a draft version. Another platform owner publishes it after you set its features."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Identity</legend>
            <label>
              Name
              <Input
                className="mt-1"
                value={name}
                maxLength={80}
                required
                onChange={(event) => {
                  setName(event.target.value);
                  if (!plan && !codeEdited) setCode(suggestCatalogueCode(event.target.value));
                }}
              />
            </label>
            {plan ? (
              <div>
                <span>Code</span>
                <p className="mt-2 font-mono text-xs text-muted-foreground">{plan.code}</p>
              </div>
            ) : (
              <label>
                Code
                <Input
                  className="mt-1 font-mono"
                  value={code}
                  maxLength={40}
                  required
                  onChange={(event) => {
                    setCodeEdited(true);
                    setCode(event.target.value.trim().toLowerCase());
                  }}
                />
              </label>
            )}
            <label className="sm:col-span-2">
              Summary
              <Textarea
                className="mt-1"
                rows={2}
                maxLength={500}
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>
            <label>
              Audience
              <Input
                className="mt-1"
                maxLength={120}
                placeholder="e.g. Growing small businesses"
                value={audience}
                onChange={(event) => setAudience(event.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Tier rank
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  value={rank}
                  onChange={(event) => setRank(event.target.value)}
                />
              </label>
              <label>
                Display order
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  value={sortOrder}
                  onChange={(event) => setSortOrder(event.target.value)}
                />
              </label>
            </div>
          </fieldset>

          {!plan ? (
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className={legendClass}>Base price (USD)</legend>
              <label>
                Monthly price
                <Input
                  className="mt-1"
                  inputMode="decimal"
                  placeholder="29.00"
                  autoComplete="off"
                  value={monthly}
                  onChange={(event) => setMonthly(event.target.value)}
                />
              </label>
              <label>
                Yearly price (optional)
                <Input
                  className="mt-1"
                  inputMode="decimal"
                  placeholder="290.00"
                  autoComplete="off"
                  value={yearly}
                  onChange={(event) => setYearly(event.target.value)}
                />
                {yearlyHint ? (
                  <span className="mt-1 block text-xs text-muted-foreground" role="status">
                    {yearlyHint}
                  </span>
                ) : null}
              </label>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Country prices are generated from the price book after the first version is
                published.
              </p>
            </fieldset>
          ) : null}

          {!plan ? (
            <fieldset className="grid gap-3">
              <legend className={legendClass}>Starting features</legend>
              <label>
                Copy features from
                <select
                  className={fieldClass}
                  value={template}
                  onChange={(event) => setTemplate(event.target.value)}
                >
                  <option value="">Catalogue defaults only</option>
                  {/* lookup-fixed-enum: Published price-book plans from the plan catalogue. */}
                  {templates.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.name} (live version)
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          ) : null}

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Trial and availability</legend>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={trialEnabled}
                onChange={(event) => setTrialEnabled(event.target.checked)}
              />
              Offer a free trial
            </label>
            <label>
              Trial length (days)
              <Input
                className="mt-1"
                inputMode="numeric"
                value={trialDays}
                onChange={(event) => setTrialDays(event.target.value)}
              />
            </label>
            {plan ? (
              <>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={isActive}
                    onChange={(event) => setIsActive(event.target.checked)}
                  />
                  <span>
                    Available for sale
                    <span className="block text-xs text-muted-foreground">
                      Existing subscribers keep the plan when sales stop.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={isPublic}
                    disabled={!published}
                    onChange={(event) => setIsPublic(event.target.checked)}
                  />
                  <span>
                    Show on the public price list
                    <span className="block text-xs text-muted-foreground">
                      {published
                        ? "Private plans are not listed publicly; checkout can still sell them."
                        : "Publish a version first."}
                    </span>
                  </span>
                </label>
              </>
            ) : null}
          </fieldset>

          <label>
            Reason (recorded in the audit log)
            <Input
              className="mt-1"
              value={reason}
              maxLength={1000}
              required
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
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : plan ? "Save changes" : "Create plan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
