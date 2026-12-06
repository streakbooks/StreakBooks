import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Trash2 } from "lucide-react";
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
  addonInput,
  addonStatusLabels,
  addonStatuses,
  type Addon,
  type AddonCatalogue,
  type AddonStatus,
} from "@/lib/platform/addons";
import { saveAddon } from "@/lib/platform/addons.functions";
import { parseMajorToMinor, yearlyPriceProblem } from "@/lib/platform/plan-catalogue";
import { suggestCatalogueCode } from "@/lib/platform/product-catalogue";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const legendClass = "mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

type FeatureLine = { featureKey: string; increment: string };

/**
 * Create or edit an add-on: what it costs, what it unlocks or raises, and who can have it. The
 * database validates every field again and refuses an add-on on sale that unlocks nothing.
 */
export function AddonFormDialog({
  addon,
  catalogue,
  onClose,
  onSaved,
}: {
  addon: Addon | null;
  catalogue: AddonCatalogue;
  onClose: () => void;
  onSaved: (code: string, created: boolean) => void | Promise<void>;
}) {
  const save = useServerFn(saveAddon);
  const [name, setName] = useState(addon?.name ?? "");
  const [code, setCode] = useState(addon?.code ?? "");
  const [codeEdited, setCodeEdited] = useState(false);
  const [description, setDescription] = useState(addon?.description ?? "");
  const [status, setStatus] = useState<AddonStatus>(addon?.status ?? "draft");
  const [currency, setCurrency] = useState(addon?.currency ?? "USD");
  const [monthly, setMonthly] = useState(addon ? (addon.monthlyAmountMinor / 100).toFixed(2) : "");
  const [yearly, setYearly] = useState(
    addon?.yearlyAmountMinor != null ? (addon.yearlyAmountMinor / 100).toFixed(2) : "",
  );
  const [unitLabel, setUnitLabel] = useState(addon?.unitLabel ?? "pack");
  const [maxQuantity, setMaxQuantity] = useState(String(addon?.maxQuantity ?? 1));
  const [plans, setPlans] = useState<string[]>(addon?.compatiblePlans ?? []);
  const [industries, setIndustries] = useState<string[]>(addon?.eligibleIndustries ?? []);
  const [lines, setLines] = useState<FeatureLine[]>(
    addon?.features.map((f) => ({
      featureKey: f.featureKey,
      increment: f.limitIncrement == null ? "" : String(f.limitIncrement),
    })) ?? [],
  );
  const [adding, setAdding] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const featureByKey = useMemo(
    () => new Map(catalogue.features.map((f) => [f.key, f])),
    [catalogue.features],
  );
  const unused = catalogue.features.filter((f) => !lines.some((l) => l.featureKey === f.key));

  function toggle(list: string[], value: string, set: (next: string[]) => void) {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  async function submit() {
    setError(null);
    const monthlyMinor = parseMajorToMinor(monthly);
    const yearlyMinor = yearly.trim() ? parseMajorToMinor(yearly) : null;
    if (monthlyMinor == null) {
      setError("Enter the monthly price, for example 9 or 9.50.");
      return;
    }
    if (yearly.trim() && yearlyMinor == null) {
      setError("Enter the yearly price, for example 90, or leave it empty.");
      return;
    }
    const yearlyIssue = yearlyPriceProblem(monthlyMinor, yearlyMinor);
    if (yearlyIssue) {
      setError(yearlyIssue);
      return;
    }
    const features: { featureKey: string; limitIncrement: number | null }[] = [];
    for (const line of lines) {
      const text = line.increment.trim();
      if (text && !/^\d+$/.test(text)) {
        setError(
          `The limit increase for ${featureByKey.get(line.featureKey)?.label ?? line.featureKey} must be a whole number.`,
        );
        return;
      }
      features.push({ featureKey: line.featureKey, limitIncrement: text ? Number(text) : null });
    }
    const parsed = addonInput.safeParse({
      code: addon ? addon.code : code,
      name,
      description,
      status,
      currency,
      monthlyAmountMinor: monthlyMinor,
      yearlyAmountMinor: yearlyMinor,
      unitLabel,
      maxQuantity: /^\d+$/.test(maxQuantity.trim()) ? Number(maxQuantity.trim()) : -1,
      compatiblePlans: plans,
      eligibleIndustries: industries,
      features,
      expectedVersion: addon ? addon.version : null,
      reason,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form.");
      return;
    }
    setPending(true);
    try {
      const result = await save({ data: parsed.data });
      await onSaved(result.code, !addon);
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
          <DialogTitle>{addon ? `Edit ${addon.name}` : "New add-on"}</DialogTitle>
          <DialogDescription>
            An add-on grants access only while it is assigned to a business. Changes to features
            apply to every business that has it.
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
                  if (!addon && !codeEdited) setCode(suggestCatalogueCode(event.target.value));
                }}
              />
            </label>
            {addon ? (
              <div>
                <span>Code</span>
                <p className="mt-2 font-mono text-xs text-muted-foreground">{addon.code}</p>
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
              Description
              <Textarea
                className="mt-1"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <label>
              Status
              <select
                className={fieldClass}
                value={status}
                onChange={(event) => setStatus(event.target.value as AddonStatus)}
              >
                {/* lookup-fixed-enum: add-on lifecycle statuses. */}
                {addonStatuses.map((s) => (
                  <option key={s} value={s}>
                    {addonStatusLabels[s]}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Price and quantity</legend>
            <label>
              Currency
              <select
                className={fieldClass}
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                {/* lookup-fixed-enum: active billing currencies from the add-on catalogue. */}
                {catalogue.currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Unit label
              <Input
                className="mt-1"
                value={unitLabel}
                maxLength={30}
                placeholder="pack, seat, location"
                onChange={(event) => setUnitLabel(event.target.value)}
              />
            </label>
            <label>
              Monthly price per unit
              <Input
                className="mt-1"
                inputMode="decimal"
                placeholder="9.00"
                value={monthly}
                onChange={(event) => setMonthly(event.target.value)}
              />
            </label>
            <label>
              Yearly price per unit (optional)
              <Input
                className="mt-1"
                inputMode="decimal"
                placeholder="90.00"
                value={yearly}
                onChange={(event) => setYearly(event.target.value)}
              />
            </label>
            <label>
              Maximum quantity per business
              <Input
                className="mt-1"
                inputMode="numeric"
                value={maxQuantity}
                onChange={(event) => setMaxQuantity(event.target.value)}
              />
            </label>
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className={legendClass}>What it unlocks</legend>
            {lines.length === 0 ? (
              <p className="text-muted-foreground">
                No features yet. Add at least one before putting the add-on on sale.
              </p>
            ) : (
              <ul className="grid gap-2" aria-label="Add-on features">
                {lines.map((line, index) => {
                  const feature = featureByKey.get(line.featureKey);
                  const metered = feature ? feature.metering !== "none" : false;
                  return (
                    <li
                      key={line.featureKey}
                      className="flex flex-wrap items-center gap-2 rounded-md border p-2"
                    >
                      <span className="min-w-40 flex-1 font-medium">
                        {feature?.label ?? line.featureKey}
                      </span>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        {metered ? "Limit increase per unit" : "Increase (optional)"}
                        <Input
                          className="h-8 w-28"
                          inputMode="numeric"
                          aria-label={`Limit increase for ${feature?.label ?? line.featureKey}`}
                          placeholder={metered ? "e.g. 100" : "Unlock only"}
                          value={line.increment}
                          onChange={(event) =>
                            setLines(
                              lines.map((l, i) =>
                                i === index ? { ...l, increment: event.target.value } : l,
                              ),
                            )
                          }
                        />
                      </label>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Remove ${feature?.label ?? line.featureKey}`}
                        onClick={() => setLines(lines.filter((_, i) => i !== index))}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-56 flex-1">
                Add a feature
                <select
                  className={fieldClass}
                  value={adding}
                  onChange={(event) => setAdding(event.target.value)}
                >
                  <option value="">Choose a feature…</option>
                  {/* lookup-fixed-enum: billing feature catalogue from the add-on catalogue. */}
                  {unused.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="button"
                variant="secondary"
                disabled={!adding}
                onClick={() => {
                  setLines([...lines, { featureKey: adding, increment: "" }]);
                  setAdding("");
                }}
              >
                Add feature
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Limits add to the plan&apos;s limit (per unit bought). Kill switches, industry rules
              and suspensions still override an add-on.
            </p>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Who can have it</legend>
            <div>
              <p className="mb-1">Compatible plans</p>
              <p className="mb-2 text-xs text-muted-foreground">None ticked means every plan.</p>
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2">
                {catalogue.plans.map((p) => (
                  <label key={p.code} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={plans.includes(p.code)}
                      onChange={() => toggle(plans, p.code, setPlans)}
                    />
                    {p.name}
                    {!p.isActive ? (
                      <span className="text-xs text-muted-foreground">(not on sale)</span>
                    ) : null}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1">Eligible industries</p>
              <p className="mb-2 text-xs text-muted-foreground">
                None ticked means every industry.
              </p>
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2">
                {catalogue.industries.map((i) => (
                  <label key={i.code} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={industries.includes(i.code)}
                      onChange={() => toggle(industries, i.code, setIndustries)}
                    />
                    {i.name}
                  </label>
                ))}
              </div>
            </div>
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
              {pending ? "Saving…" : addon ? "Save changes" : "Create add-on"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
