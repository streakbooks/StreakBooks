import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { isValidTaxDate } from "@/lib/tax/tax-input-validation";
import { suggestTaxCodes, type TaxCodeEvidence } from "@/lib/documents/idp/tax-suggestions";

function safeText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
}

export const getDocumentIdpTaxSuggestions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      documentDate: string | null;
      lines: Array<{ description: string; rateBps: number | null }>;
    }) => {
      if (input.documentDate !== null && !isValidTaxDate(input.documentDate))
        throw new Error("A tax suggestion date must be a real YYYY-MM-DD date.");
      if (!Array.isArray(input.lines) || input.lines.length > 50)
        throw new Error("Tax suggestions support up to 50 invoice lines.");
      const lines = input.lines.flatMap((line) => {
        if (!line || typeof line !== "object") return [];
        const description = safeText(line.description, 300);
        const rateBps = line.rateBps === null ? null : Number(line.rateBps);
        if (
          !description ||
          (rateBps !== null && (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000))
        )
          return [];
        return [{ description, rateBps }];
      });
      return {
        companyId: assertUuid(input.companyId),
        documentDate: input.documentDate,
        lines,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    await assertCompanyPermission(context.supabase, data.companyId, "accounting.view");
    if (!data.documentDate || !data.lines.some((line) => line.rateBps !== null && line.rateBps > 0))
      return suggestTaxCodes({
        documentDate: data.documentDate,
        jurisdictionCode: null,
        lines: data.lines,
        codes: [],
      });

    const { data: settings, error: settingsError } = await context.supabase
      .from("company_tax_settings" as never)
      .select("jurisdiction_code" as never)
      .eq("company_id" as never, data.companyId as never)
      .maybeSingle();
    if (settingsError) throw new Error(settingsError.message);
    const rawJurisdiction =
      settings && typeof settings === "object" && "jurisdiction_code" in settings
        ? (settings as { jurisdiction_code: unknown }).jurisdiction_code
        : null;
    const jurisdictionCode =
      typeof rawJurisdiction === "string" && rawJurisdiction.trim()
        ? rawJurisdiction.trim().toUpperCase()
        : null;

    const { data: rows, error } = await context.supabase
      .from("tax_codes" as never)
      .select(
        "id, code, name, treatment, applies_to, is_recoverable, is_active, tax_rates(rate_bps, effective_from, effective_to, is_active, jurisdiction_code)" as never,
      )
      .eq("company_id" as never, data.companyId as never)
      .eq("is_active" as never, true as never)
      .in("applies_to" as never, ["purchases", "both"] as never)
      .eq("tax_rates.company_id" as never, data.companyId as never)
      .order("code" as never)
      .limit(500);
    if (error) throw new Error(error.message);

    type TaxCodeRow = {
      id: string;
      code: string;
      name: string;
      treatment: string;
      applies_to: string;
      is_recoverable: boolean;
      is_active: boolean;
      tax_rates:
        | {
            rate_bps: number;
            effective_from: string;
            effective_to: string | null;
            is_active: boolean;
            jurisdiction_code: string | null;
          }
        | Array<{
            rate_bps: number;
            effective_from: string;
            effective_to: string | null;
            is_active: boolean;
            jurisdiction_code: string | null;
          }>
        | null;
    };
    const codes: TaxCodeEvidence[] = ((rows ?? []) as unknown as TaxCodeRow[]).flatMap((row) => {
      const rate = Array.isArray(row.tax_rates) ? row.tax_rates[0] : row.tax_rates;
      if (!rate) return [];
      return [
        {
          id: row.id,
          code: row.code,
          name: row.name,
          treatment: row.treatment,
          appliesTo: row.applies_to,
          rateBps: Number(rate.rate_bps),
          effectiveFrom: rate.effective_from,
          effectiveTo: rate.effective_to,
          jurisdictionCode: rate.jurisdiction_code?.trim().toUpperCase() || null,
          isActive: row.is_active && rate.is_active,
          isRecoverable: row.is_recoverable,
        },
      ];
    });
    return suggestTaxCodes({
      documentDate: data.documentDate,
      jurisdictionCode,
      lines: data.lines,
      codes,
    });
  });
