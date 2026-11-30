/** Attachment entity ids. No dependencies, so route search parsing stays out of the bill helpers. */
export const ATTACHMENT_ENTITY_TYPES = [
  "sales_invoice",
  "sales_quote",
  "sales_credit_note",
  "sales_receipt",
  "purchase_bill",
  "purchase_order",
  "purchase_credit_note",
  "contact",
  "journal",
  "company",
  "purchase_expense",
  "expense_claim",
  "expense_receipt_inbox",
  "product",
  "recurring_journal",
  "project",
  "bank_transfer",
  "money_sales_receipt",
  "money_customer_refund",
  "money_supplier_refund",
  "money_receive",
  "money_deposit",
  "money_card_payment",
  "money_adjustment",
  "payroll_employee",
] as const;
export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export function isAttachmentEntityType(v: unknown): v is AttachmentEntityType {
  return typeof v === "string" && (ATTACHMENT_ENTITY_TYPES as readonly string[]).includes(v);
}
