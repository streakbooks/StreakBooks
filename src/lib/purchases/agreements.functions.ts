import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import {
  assertOrderDate,
  validatePurchaseOrderLines,
  type PurchaseOrderLineInput,
} from "./purchase-order";

export const purchaseAgreementTypes = ["blanket", "template"] as const;
export const purchaseAgreementStatuses = ["draft", "active", "closed", "cancelled"] as const;
export type PurchaseAgreementType = (typeof purchaseAgreementTypes)[number];
export type PurchaseAgreementStatus = (typeof purchaseAgreementStatuses)[number];
export type PurchaseAgreement = {
  id: string;
  agreement_number: string;
  title: string;
  agreement_type: PurchaseAgreementType;
  supplier_id: string | null;
  supplier_name?: string;
  currency_code: string;
  valid_from: string;
  valid_until: string;
  terms: string;
  lines: PurchaseOrderLineInput[];
  total_minor: number;
  status: PurchaseAgreementStatus;
  version: number;
  created_by: string;
  releases?: Array<{
    id: string;
    supplier_id: string;
    supplier_name?: string;
    purchase_order_id: string;
    total_minor: number;
    lines: Array<{ lineIndex: number; quantity: number }>;
    created_at: string;
  }>;
  events?: Array<{ id: string; action: string; created_at: string }>;
};

function mutationError(error: { message: string; code?: string }): never {
  if (error.code === "PGRST202" || error.code === "42P01")
    throw new Error("The purchase agreements migration must be applied before using this workflow");
  throw new Error(error.message);
}

function assertVersion(value: number | undefined) {
  if (!Number.isSafeInteger(value) || value! < 1)
    throw new Error("Reload the agreement before continuing");
  return value!;
}

export const listPurchaseAgreements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { companyId: string; status?: PurchaseAgreementStatus | "all"; search?: string }) => {
      const status = input.status ?? "all";
      if (status !== "all" && !purchaseAgreementStatuses.includes(status))
        throw new Error("Invalid agreement status");
      return {
        companyId: assertUuid(input.companyId),
        status,
        search: (input.search ?? "").trim().slice(0, 100),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    let query = context.supabase
      .from("purchase_agreements" as never)
      .select("*, contacts(name)")
      .eq("company_id", data.companyId);
    if (data.status !== "all") query = query.eq("status", data.status);
    if (data.search)
      query = query.ilike("agreement_number", `%${data.search.replace(/[\\%_]/g, "\\$&")}%`);
    const { data: rows, error } = await query.order("created_at", { ascending: false }).limit(100);
    if (error) mutationError(error);
    return (rows as unknown as Array<Record<string, unknown>>).map((row) => ({
      ...row,
      supplier_name: (row["contacts"] as { name?: string } | null)?.name ?? null,
      contacts: undefined,
    })) as unknown as PurchaseAgreement[];
  });

export const getPurchaseAgreement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; id: string }) => ({
    companyId: assertUuid(input.companyId),
    id: assertUuid(input.id, "agreement"),
  }))
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    const [agreementResult, releaseResult, eventResult] = await Promise.all([
      context.supabase
        .from("purchase_agreements" as never)
        .select("*, contacts(name)")
        .eq("company_id", data.companyId)
        .eq("id", data.id)
        .maybeSingle(),
      context.supabase
        .from("purchase_agreement_releases" as never)
        .select("*, contacts(name)")
        .eq("company_id", data.companyId)
        .eq("agreement_id", data.id)
        .order("created_at", { ascending: false })
        .limit(100),
      context.supabase
        .from("purchase_agreement_events" as never)
        .select("id,action,created_at")
        .eq("company_id", data.companyId)
        .eq("agreement_id", data.id)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (agreementResult.error) mutationError(agreementResult.error);
    if (releaseResult.error) mutationError(releaseResult.error);
    if (eventResult.error) mutationError(eventResult.error);
    if (!agreementResult.data) throw new Error("Agreement not found");
    const agreement = agreementResult.data as unknown as Record<string, unknown>;
    const releases = (releaseResult.data as unknown as Array<Record<string, unknown>>).map(
      (row) => ({
        ...row,
        supplier_name: (row["contacts"] as { name?: string } | null)?.name ?? null,
        contacts: undefined,
      }),
    );
    return {
      ...agreement,
      supplier_name: (agreement["contacts"] as { name?: string } | null)?.name ?? null,
      contacts: undefined,
      releases,
      events: eventResult.data,
    } as unknown as PurchaseAgreement;
  });

export type SavePurchaseAgreementInput = {
  companyId: string;
  id?: string;
  version?: number;
  requestId: string;
  title: string;
  agreementType: PurchaseAgreementType;
  supplierId?: string;
  currencyCode: string;
  validFrom: string;
  validUntil: string;
  terms?: string;
  lines: PurchaseOrderLineInput[];
};

export const savePurchaseAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SavePurchaseAgreementInput) => {
    const title = input.title.trim();
    if (title.length < 3 || title.length > 160)
      throw new Error("Enter a title from 3 to 160 characters");
    if (!purchaseAgreementTypes.includes(input.agreementType))
      throw new Error("Choose a supported agreement type");
    const supplierId = input.supplierId ? assertUuid(input.supplierId, "supplier") : null;
    if ((input.agreementType === "blanket") !== Boolean(supplierId))
      throw new Error(
        "Blanket orders require one supplier; templates can be reused with different suppliers",
      );
    const currencyCode = input.currencyCode.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Choose a valid currency");
    const validFrom = assertOrderDate(input.validFrom);
    const validUntil = assertOrderDate(input.validUntil);
    if (validUntil < validFrom) throw new Error("Agreement end date cannot precede its start date");
    const terms = (input.terms ?? "").trim();
    if (terms.length > 4000) throw new Error("Terms must be at most 4000 characters");
    return {
      companyId: assertUuid(input.companyId),
      id: input.id ? assertUuid(input.id, "agreement") : null,
      version: input.id ? assertVersion(input.version) : null,
      requestId: assertUuid(input.requestId, "request"),
      title,
      agreementType: input.agreementType,
      supplierId,
      currencyCode,
      validFrom,
      validUntil,
      terms,
      lines: validatePurchaseOrderLines(input.lines).map(
        ({ description, accountId, quantity, unitPriceMinor, discountMinor, taxRateBps }) => ({
          description,
          accountId,
          quantity,
          unitPriceMinor,
          discountMinor,
          taxRateBps,
        }),
      ),
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.draft");
    const { companyId, ...payload } = data;
    const { data: result, error } = await context.supabase.rpc(
      "save_purchase_agreement" as never,
      { _company: companyId, _payload: payload } as never,
    );
    if (error) mutationError(error);
    return result as unknown as PurchaseAgreement;
  });

export type ManagePurchaseAgreementInput = {
  companyId: string;
  id: string;
  version: number;
  action: "activate" | "release" | "close" | "cancel";
  requestId?: string;
  supplierId?: string;
  lines?: Array<{ lineIndex: number; quantity: number }>;
};

export const managePurchaseAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ManagePurchaseAgreementInput) => {
    if (!["activate", "release", "close", "cancel"].includes(input.action))
      throw new Error("Invalid agreement action");
    const lines = input.lines ?? [];
    if (input.action === "release" && (!lines.length || lines.length > 200))
      throw new Error("Select at least one agreement line");
    if (new Set(lines.map((line) => line.lineIndex)).size !== lines.length)
      throw new Error("Each agreement line may appear only once");
    for (const line of lines) {
      if (
        !Number.isSafeInteger(line.lineIndex) ||
        line.lineIndex < 0 ||
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0 ||
        line.quantity > 1e9 ||
        line.quantity !== Number(line.quantity.toFixed(6))
      )
        throw new Error("Enter valid release quantities");
    }
    return {
      companyId: assertUuid(input.companyId),
      id: assertUuid(input.id, "agreement"),
      version: assertVersion(input.version),
      action: input.action,
      payload: {
        ...(input.action === "release"
          ? {
              requestId: assertUuid(input.requestId ?? "", "release request"),
              supplierId: input.supplierId ? assertUuid(input.supplierId, "supplier") : null,
              lines,
            }
          : {}),
      },
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(
      context.supabase,
      data.companyId,
      data.action === "activate" ? "purchases.authorise" : "purchases.draft",
    );
    const { data: result, error } = await context.supabase.rpc(
      "manage_purchase_agreement" as never,
      {
        _company: data.companyId,
        _id: data.id,
        _version: data.version,
        _action: data.action,
        _payload: data.payload,
      } as never,
    );
    if (error) mutationError(error);
    return result as unknown as {
      agreement: PurchaseAgreement;
      release?: PurchaseAgreement["releases"] extends Array<infer R> ? R : never;
      purchase_order_id?: string;
    };
  });
