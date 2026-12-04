export type DuplicateCandidate = {
  documentId: string;
  matchKey?: string;
  entityType: "purchase_bill" | "purchase_expense" | "expense_claim_line" | "sales_invoice";
  counterpartyId: string | null;
  counterpartyName: string;
  reference: string | null;
  totalMinor: number;
  currency: string;
  date: string;
};

export type DuplicateSignal = {
  documentId: string;
  matchKey: string;
  entityType: DuplicateCandidate["entityType"];
  counterpartyName: string;
  reference: string | null;
  totalMinor: number;
  currency: string;
  date: string;
  confidence: number;
  reasons: Array<"counterparty_reference" | "counterparty_amount_date">;
};

export type DuplicateLookupCandidate = {
  counterpartyId: string | null;
  counterpartyName: string;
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

export function normalizeCounterpartyName(value: string): string {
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
  const counterpartyName = normalizeCounterpartyName(candidate.counterpartyName);
  const reference = normalizeReference(candidate.reference);
  return existing.flatMap((record) => {
    if (
      record.counterpartyId &&
      candidate.counterpartyId &&
      record.counterpartyId !== candidate.counterpartyId
    )
      return [];
    if (normalizeCounterpartyName(record.counterpartyName) !== counterpartyName) return [];
    const reasons: DuplicateSignal["reasons"] = [];
    const sameReference = Boolean(reference) && reference === normalizeReference(record.reference);
    const sameFinancialTuple =
      candidate.totalMinor !== undefined &&
      candidate.currency !== undefined &&
      candidate.date !== undefined &&
      record.totalMinor === candidate.totalMinor &&
      record.currency.toUpperCase() === candidate.currency.toUpperCase() &&
      record.date === candidate.date;
    if (sameReference) reasons.push("counterparty_reference");
    if (sameFinancialTuple) reasons.push("counterparty_amount_date");
    if (!reasons.length) return [];
    return [
      {
        documentId: record.documentId,
        matchKey: record.matchKey ?? record.documentId,
        entityType: record.entityType,
        counterpartyName: record.counterpartyName,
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
