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
import { friendlyAuthError } from "@/lib/auth-helpers";
import { saveCoupon } from "@/lib/billing/coupon-admin.functions";
import { parseMajorToMinor } from "@/lib/platform/plan-catalogue";
import type { Promotion, PromotionsData } from "@/lib/platform/promotions";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
const legendClass = "mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

const minorText = (minor: number | null | undefined) =>
  minor == null ? "" : `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
const wholeOrNull = (text: string): number | null | "bad" => {
  const value = text.trim();
  if (!value) return null;
  return /^\d{1,9}$/.test(value) && Number(value) >= 1 ? Number(value) : "bad";
};

/**
 * Create a promo code or edit its rules. Codes are saved through the existing audited coupon path;
 * once a code has been used or linked at a provider, its discount terms are fixed by the database.
 */
export function PromotionFormDialog({
  promotion,
  data,
  onClose,
  onSaved,
}: {
  promotion: Promotion | null;
  data: PromotionsData;
  onClose: () => void;
  onSaved: (code: string, created: boolean) => void | Promise<void>;
}) {
  const save = useServerFn(saveCoupon);
  const locked = promotion?.termsLocked ?? false;
  const [code, setCode] = useState(promotion?.code ?? "");
  const [name, setName] = useState(promotion?.name ?? "");
  const [kind, setKind] = useState<"percent" | "amount">(
    promotion?.kind === "amount" ? "amount" : "percent",
  );
  const [percent, setPercent] = useState(
    promotion?.kind === "percent" ? minorText(promotion.percentBps) : "",
  );
  const [amount, setAmount] = useState(
    promotion?.kind === "amount" ? minorText(promotion.amountMinor) : "",
  );
  const [currency, setCurrency] = useState(promotion?.amountCurrency ?? "USD");
  const [durationType, setDurationType] = useState(promotion?.durationType ?? "once");
  const [months, setMonths] = useState(String(promotion?.durationMonths ?? 3));
  const [intervals, setIntervals] = useState(promotion?.intervals ?? "any");
  const [plans, setPlans] = useState<string[]>(promotion?.planCodes ?? []);
  const [countries, setCountries] = useState((promotion?.countries ?? []).join(", "));
  const [startsOn, setStartsOn] = useState(promotion?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(promotion?.endsOn ?? "");
  const [maxRedemptions, setMaxRedemptions] = useState(
    promotion?.maxRedemptions != null ? String(promotion.maxRedemptions) : "",
  );
  const [perAccount, setPerAccount] = useState(
    promotion ? (promotion.perAccountLimit != null ? String(promotion.perAccountLimit) : "") : "1",
  );
  const [minPurchase, setMinPurchase] = useState(minorText(promotion?.minPurchaseMinor));
  const [minCurrency, setMinCurrency] = useState(promotion?.minPurchaseCurrency ?? "USD");
  const [active, setActive] = useState(promotion?.isActive ?? false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    const codeValue = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(codeValue)) {
      setError("Codes use 3-40 capital letters, digits, dashes or underscores.");
      return;
    }
    const percentBps = kind === "percent" ? parseMajorToMinor(percent) : 0;
    if (kind === "percent" && (percentBps == null || percentBps < 1 || percentBps > 5000)) {
      setError("Enter a percentage between 0.01 and 50.");
      return;
    }
    const amountMinor = kind === "amount" ? parseMajorToMinor(amount) : 0;
    if (kind === "amount" && (amountMinor == null || amountMinor < 1)) {
      setError("Enter the discount amount, for example 5 or 5.50.");
      return;
    }
    const durationMonths = durationType === "repeating" ? wholeOrNull(months) : null;
    if (
      durationType === "repeating" &&
      (typeof durationMonths !== "number" || durationMonths > 36)
    ) {
      setError("A repeating discount lasts 1-36 months.");
      return;
    }
    const countryList = countries
      .split(/[\s,]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    const unknown = countryList.filter((c) => !data.countries.some((k) => k.code === c));
    if (unknown.length > 0) {
      setError(`Unknown country code: ${unknown.join(", ")}. Use two-letter codes such as GB.`);
      return;
    }
    const max = wholeOrNull(maxRedemptions);
    const perAccountLimit = wholeOrNull(perAccount);
    if (max === "bad" || perAccountLimit === "bad") {
      setError("Limits are whole numbers of 1 or more, or empty for no limit.");
      return;
    }
    const minMinor = minPurchase.trim() ? parseMajorToMinor(minPurchase) : null;
    if (minPurchase.trim() && (minMinor == null || minMinor < 1)) {
      setError("Enter the minimum purchase, for example 20, or leave it empty.");
      return;
    }
    if (startsOn && endsOn && endsOn < startsOn) {
      setError("The end date must be on or after the start date.");
      return;
    }
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    setPending(true);
    try {
      await save({
        data: {
          code: codeValue,
          name: name.trim(),
          kind,
          percentBps: kind === "percent" ? (percentBps ?? 0) : 0,
          amountMinor: kind === "amount" ? (amountMinor ?? 0) : 0,
          amountCurrency: kind === "amount" ? currency : "",
          durationType,
          durationMonths: typeof durationMonths === "number" ? durationMonths : null,
          intervals,
          planCodes: plans,
          countries: countryList,
          startsOn,
          endsOn,
          maxRedemptions: max,
          perAccountLimit,
          minPurchaseMinor: minMinor,
          minPurchaseCurrency: minMinor ? minCurrency : "",
          active,
          reason: reason.trim(),
        },
      });
      await onSaved(codeValue, !promotion);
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
          <DialogTitle>{promotion ? `Edit ${promotion.code}` : "New promo code"}</DialogTitle>
          <DialogDescription>
            Customers enter the code at checkout. The discount is applied by the payment provider
            and counted only when the provider confirms payment. One code per checkout.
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
            <legend className={legendClass}>Code</legend>
            <label>
              Code
              <Input
                className="mt-1 font-mono uppercase"
                value={code}
                maxLength={40}
                disabled={!!promotion}
                required
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
            </label>
            <label>
              Display name
              <Input
                className="mt-1"
                value={name}
                maxLength={120}
                placeholder="Spring 10% off"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={locked}>
            <legend className={legendClass}>Discount</legend>
            {locked ? (
              <p className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground sm:col-span-2">
                This code has been used or linked at a provider, so its discount cannot change.
                Create a new code for different terms.
              </p>
            ) : null}
            <label>
              Discount type
              <select
                className={fieldClass}
                value={kind}
                onChange={(event) => setKind(event.target.value as "percent" | "amount")}
              >
                <option value="percent">Percentage off</option>
                <option value="amount">Fixed amount off</option>
              </select>
            </label>
            {kind === "percent" ? (
              <label>
                Percentage (up to 50)
                <Input
                  className="mt-1"
                  inputMode="decimal"
                  placeholder="10"
                  value={percent}
                  onChange={(event) => setPercent(event.target.value)}
                />
              </label>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <label>
                  Amount
                  <Input
                    className="mt-1"
                    inputMode="decimal"
                    placeholder="5.00"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                </label>
                <label>
                  Currency
                  <select
                    className={fieldClass}
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                  >
                    {/* lookup-fixed-enum: active billing currencies from platform_promotions. */}
                    {data.currencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <label>
              Applies to
              <select
                className={fieldClass}
                value={durationType}
                onChange={(event) =>
                  setDurationType(event.target.value as "once" | "repeating" | "forever")
                }
              >
                <option value="once">The first payment only</option>
                <option value="repeating">Each payment for a number of months</option>
                <option value="forever">Every payment</option>
              </select>
            </label>
            {durationType === "repeating" ? (
              <label>
                Months (1-36)
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  value={months}
                  onChange={(event) => setMonths(event.target.value)}
                />
              </label>
            ) : null}
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Where it applies</legend>
            <label>
              Billing period
              <select
                className={fieldClass}
                value={intervals}
                onChange={(event) => setIntervals(event.target.value as "any" | "month" | "year")}
              >
                <option value="any">Monthly and yearly</option>
                <option value="month">Monthly only</option>
                <option value="year">Yearly only</option>
              </select>
            </label>
            <label>
              Countries (optional)
              <Input
                className="mt-1 uppercase"
                placeholder="GB, IE"
                value={countries}
                onChange={(event) => setCountries(event.target.value)}
              />
            </label>
            <div className="sm:col-span-2">
              <p className="mb-1">Plans</p>
              <p className="mb-2 text-xs text-muted-foreground">None ticked means every plan.</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border p-2">
                {data.plans.map((p) => (
                  <label key={p.code} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={plans.includes(p.code)}
                      onChange={() =>
                        setPlans(
                          plans.includes(p.code)
                            ? plans.filter((x) => x !== p.code)
                            : [...plans, p.code],
                        )
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Industry and business restrictions are set on the code&apos;s Eligibility tab.
            </p>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className={legendClass}>Dates and limits</legend>
            <label>
              Starts on (optional)
              <Input
                className="mt-1"
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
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
            <label>
              Total redemptions (optional)
              <Input
                className="mt-1"
                inputMode="numeric"
                placeholder="No limit"
                value={maxRedemptions}
                onChange={(event) => setMaxRedemptions(event.target.value)}
              />
            </label>
            <label>
              Uses per customer account (optional)
              <Input
                className="mt-1"
                inputMode="numeric"
                placeholder="No limit"
                value={perAccount}
                onChange={(event) => setPerAccount(event.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2 sm:col-span-2">
              <label>
                Minimum purchase (optional)
                <Input
                  className="mt-1"
                  inputMode="decimal"
                  placeholder="20.00"
                  value={minPurchase}
                  onChange={(event) => setMinPurchase(event.target.value)}
                />
              </label>
              <label>
                Minimum purchase currency
                <select
                  className={fieldClass}
                  value={minCurrency}
                  onChange={(event) => setMinCurrency(event.target.value)}
                >
                  {/* lookup-fixed-enum: active billing currencies from platform_promotions. */}
                  {data.currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!promotion ? (
              <label className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(event) => setActive(event.target.checked)}
                />
                Turn the code on now
              </label>
            ) : null}
          </fieldset>

          <label>
            Reason (recorded in the audit log)
            <Input
              className="mt-1"
              value={reason}
              maxLength={500}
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
              {pending ? "Saving…" : promotion ? "Save changes" : "Create code"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
