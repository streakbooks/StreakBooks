import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import type { Json } from "@/integrations/supabase/types";
import {
  assertOrderDate,
  validatePurchaseOrderLines,
  type PurchaseOrderLineInput,
} from "./purchase-order";

export const purchaseRfqStatuses = ["draft", "open", "awarded", "cancelled"] as const;
export const purchaseRfqQuoteStatuses = [
  "awaiting_response",
  "quoted",
  "declined",
  "selected",
  "not_selected",
] as const;
export type PurchaseRfqStatus = (typeof purchaseRfqStatuses)[number];
export type PurchaseRfqQuoteStatus = (typeof purchaseRfqQuoteStatuses)[number];
export type PurchaseRfqLine = PurchaseOrderLineInput;
export type PurchaseRfqQuoteLine = {
  unitPriceMinor: number;
  discountMinor?: number;
  taxRateBps?: number;
};
export type PurchaseRfqQuote = {
  id: string;
  contact_id: string;
  supplier_name: string;
  status: PurchaseRfqQuoteStatus;
  supplier_reference: string | null;
  currency_code: string;
  lines: PurchaseRfqQuoteLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  delivery_date: string | null;
  valid_until: string | null;
  supplier_note: string;
  version: number;
};
export type PurchaseRfq = {
  id: string;
  rfq_number: string;
  title: string;
  justification: string;
  requested_on: string;
  quote_deadline: string;
  required_on: string | null;
  currency_code: string;
  lines: PurchaseRfqLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  status: PurchaseRfqStatus;
  version: number;
  purchase_order_id: string | null;
  quotes?: PurchaseRfqQuote[];
  events?: Array<{
    id: string;
    action: string;
    actor_user_id: string;
    details: Json;
    created_at: string;
  }>;
};

function validVersion(value: number) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error("Reload this RFQ before continuing");
  return value;
}

function schemaError(error: { message: string; code?: string }): never {
  if (error.code === "PGRST202" || error.code === "42P01")
    throw new Error("The purchase RFQ migration must be applied before using this workflow");
  throw new Error(error.message);
}

export const listPurchaseRfqs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { companyId: string; status?: PurchaseRfqStatus | "all"; search?: string }) => {
      const status = input.status ?? "all";
      if (status !== "all" && !purchaseRfqStatuses.includes(status))
        throw new Error("Invalid RFQ status");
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
      .from("purchase_rfqs" as never)
      .select("*")
      .eq("company_id", data.companyId);
    if (data.status !== "all") query = query.eq("status", data.status);
    if (data.search)
      query = query.ilike("rfq_number", `%${data.search.replace(/[\\%_]/g, "\\$&")}%`);
    const { data: rows, error } = await query.order("created_at", { ascending: false }).limit(100);
    if (error) schemaError(error);
    return rows as unknown as PurchaseRfq[];
  });

export const getPurchaseRfq = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; id: string }) => ({
    companyId: assertUuid(input.companyId),
    id: assertUuid(input.id, "RFQ"),
  }))
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    const [rfqResult, quoteResult, eventResult] = await Promise.all([
      context.supabase
        .from("purchase_rfqs" as never)
        .select("*")
        .eq("company_id", data.companyId)
        .eq("id", data.id)
        .maybeSingle(),
      context.supabase
        .from("purchase_rfq_quotes" as never)
        .select("*, contacts(name)")
        .eq("company_id", data.companyId)
        .eq("rfq_id", data.id)
        .order("created_at"),
      context.supabase
        .from("purchase_rfq_events" as never)
        .select("id,action,actor_user_id,details,created_at")
        .eq("company_id", data.companyId)
        .eq("rfq_id", data.id)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (rfqResult.error) schemaError(rfqResult.error);
    if (quoteResult.error) schemaError(quoteResult.error);
    if (eventResult.error) schemaError(eventResult.error);
    if (!rfqResult.data) throw new Error("RFQ not found");
    const quotes = (quoteResult.data as unknown as Array<Record<string, unknown>>).map((row) => {
      const { contacts, ...quote } = row;
      return {
        ...quote,
        supplier_name: (contacts as { name?: string } | null)?.name ?? "Supplier",
      };
    }) as unknown as PurchaseRfqQuote[];
    return {
      ...(rfqResult.data as unknown as PurchaseRfq),
      quotes,
      events: eventResult.data as unknown as NonNullable<PurchaseRfq["events"]>,
    };
  });

export type SavePurchaseRfqInput = {
  companyId: string;
  id?: string;
  version?: number;
  requestId: string;
  title: string;
  justification?: string;
  requestedOn: string;
  quoteDeadline: string;
  requiredOn?: string;
  currencyCode: string;
  lines: PurchaseRfqLine[];
};

export const savePurchaseRfq = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SavePurchaseRfqInput) => {
    const title = input.title.trim();
    if (title.length < 3 || title.length > 160)
      throw new Error("Enter an RFQ title from 3 to 160 characters");
    const currencyCode = input.currencyCode.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Choose a valid currency");
    const requestedOn = assertOrderDate(input.requestedOn);
    const quoteDeadline = assertOrderDate(input.quoteDeadline);
    const requiredOn = input.requiredOn ? assertOrderDate(input.requiredOn) : null;
    if (quoteDeadline < requestedOn || (requiredOn && requiredOn < requestedOn))
      throw new Error("RFQ dates must be on or after the requested date");
    const justification = (input.justification ?? "").trim();
    if (justification.length > 4000)
      throw new Error("Justification must be at most 4000 characters");
    return {
      companyId: assertUuid(input.companyId),
      id: input.id ? assertUuid(input.id, "RFQ") : null,
      version: input.id ? validVersion(input.version ?? 0) : null,
      requestId: assertUuid(input.requestId, "request"),
      title,
      justification,
      requestedOn,
      quoteDeadline,
      requiredOn,
      currencyCode,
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
      "save_purchase_rfq" as never,
      { _company: companyId, _payload: payload } as never,
    );
    if (error) schemaError(error);
    return result as unknown as PurchaseRfq;
  });

export type ManagePurchaseRfqInput = {
  companyId: string;
  id: string;
  version: number;
  action: "open" | "respond" | "decline" | "award" | "cancel";
  supplierIds?: string[];
  quoteId?: string;
  quoteVersion?: number;
  lines?: PurchaseRfqQuoteLine[];
  supplierReference?: string;
  deliveryDate?: string | null;
  validUntil?: string | null;
  note?: string;
};

export const managePurchaseRfq = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ManagePurchaseRfqInput) => {
    if (!["open", "respond", "decline", "award", "cancel"].includes(input.action))
      throw new Error("Invalid RFQ action");
    const quoteAction = ["respond", "decline", "award"].includes(input.action);
    const supplierIds = input.supplierIds ?? [];
    if (input.action === "open" && (!supplierIds.length || supplierIds.length > 100))
      throw new Error("Choose between 1 and 100 suppliers");
    if (new Set(supplierIds).size !== supplierIds.length)
      throw new Error("A supplier can only be invited once");
    const lines = input.lines?.map((line, index) => {
      const unitPriceMinor = Number(line.unitPriceMinor);
      const discountMinor = Number(line.discountMinor ?? 0);
      const taxRateBps = Number(line.taxRateBps ?? 0);
      if (
        !Number.isSafeInteger(unitPriceMinor) ||
        unitPriceMinor < 0 ||
        !Number.isSafeInteger(discountMinor) ||
        discountMinor < 0 ||
        !Number.isInteger(taxRateBps) ||
        taxRateBps < 0 ||
        taxRateBps > 10000
      )
        throw new Error(`Invalid supplier quote line ${index + 1}`);
      return { unitPriceMinor, discountMinor, taxRateBps };
    });
    const note = (input.note ?? "").trim();
    if (note.length > 4000 || (input.supplierReference ?? "").length > 200)
      throw new Error("Quote note or reference is too long");
    return {
      companyId: assertUuid(input.companyId),
      id: assertUuid(input.id, "RFQ"),
      version: validVersion(input.version),
      action: input.action,
      payload: {
        supplierIds: supplierIds.map((id) => assertUuid(id, "supplier")),
        ...(quoteAction ? { quoteId: assertUuid(input.quoteId ?? "", "quote") } : {}),
        ...(input.action === "respond"
          ? {
              quoteVersion: validVersion(input.quoteVersion ?? 0),
              lines: lines ?? [],
              supplierReference: input.supplierReference?.trim() ?? "",
              deliveryDate: input.deliveryDate ? assertOrderDate(input.deliveryDate) : null,
              validUntil: input.validUntil ? assertOrderDate(input.validUntil) : null,
              note,
            }
          : {}),
      },
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(
      context.supabase,
      data.companyId,
      data.action === "award" ? "purchases.authorise" : "purchases.draft",
    );
    if (data.action === "award")
      await assertCompanyPermission(context.supabase, data.companyId, "purchases.draft");
    const { data: result, error } = await context.supabase.rpc(
      "manage_purchase_rfq" as never,
      {
        _company: data.companyId,
        _id: data.id,
        _version: data.version,
        _action: data.action,
        _payload: data.payload,
      } as never,
    );
    if (error) schemaError(error);
    return result as unknown as PurchaseRfq;
  });
