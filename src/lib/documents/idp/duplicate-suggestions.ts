export type DuplicateCandidate = {
  documentId: string;
  matchKey?: string;
  entityType: "purchase_bill" | "purchase_expense" | "expense_claim_line";
  supplierId: string | null;
  supplierName: string;
  reference: string | null;
  totalMinor: number;
  currency: string;
  date: string;
};

export type DuplicateSignal = {
  documentId: string;
  matchKey: string;
  entityType: DuplicateCandidate["entityType"];
  supplierName: string;
  reference: string | null;
  totalMinor: number;
  currency: string;
  date: string;
  confidence: number;
  reasons: Array<"supplier_reference" | "supplier_amount_date">;
};

export type DuplicateLookupCandidate = {
  supplierId: string | null;
  supplierName: string;
  reference: string | null;
  totalMinor?: number;
  currency?: string;
  date?: string;
};

function normalizeReference(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKC")
    .replace(/[\p{P}\p{Z}\s]/gu, "")
    .toLocaleLowerCase();
}

export function normalizeSupplierName(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/\s+(?:limited|ltd|incorporated|inc|corporation|corp|llc|plc)\.?$/i, "")
    .replace(/[\p{P}\p{Z}\s]/gu, "");
}

/** Match accounting records conservatively; these signals are advisory and never block writes. */
export function findAccountingDuplicateSignals(
  candidate: DuplicateLookupCandidate,
  existing: DuplicateCandidate[],
): DuplicateSignal[] {
  const supplierName = normalizeSupplierName(candidate.supplierName);
  const reference = normalizeReference(candidate.reference);
  return existing.flatMap((record) => {
    if (record.supplierId && candidate.supplierId && record.supplierId !== candidate.supplierId)
      return [];
    if (normalizeSupplierName(record.supplierName) !== supplierName) return [];
    const reasons: DuplicateSignal["reasons"] = [];
    const sameReference = Boolean(reference) && reference === normalizeReference(record.reference);
    const sameFinancialTuple =
      candidate.totalMinor !== undefined &&
      candidate.currency !== undefined &&
      candidate.date !== undefined &&
      record.totalMinor === candidate.totalMinor &&
      record.currency.toUpperCase() === candidate.currency.toUpperCase() &&
      record.date === candidate.date;
    if (sameReference) reasons.push("supplier_reference");
    if (sameFinancialTuple) reasons.push("supplier_amount_date");
    if (!reasons.length) return [];
    return [
      {
        documentId: record.documentId,
        matchKey: record.matchKey ?? record.documentId,
        entityType: record.entityType,
        supplierName: record.supplierName,
        reference: record.reference,
        totalMinor: record.totalMinor,
        currency: record.currency,
        date: record.date,
        confidence: sameReference ? 0.98 : 0.86,
        reasons,
      },
    ];
  });
}
