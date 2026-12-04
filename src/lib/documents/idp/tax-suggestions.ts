export type TaxCodeEvidence = {
  id: string;
  code: string;
  name: string;
  treatment: string;
  rateBps: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  jurisdictionCode: string | null;
  appliesTo: string;
  isActive: boolean;
  isRecoverable: boolean;
};

export type ExtractedTaxLine = { description: string; rateBps: number | null };

export function suggestTaxCodes(input: {
  documentDate: string | null;
  jurisdictionCode: string | null;
  lines: ExtractedTaxLine[];
  codes: TaxCodeEvidence[];
}) {
  return input.lines.map((line) => {
    if (line.rateBps === null)
      return { ...line, status: "rate_missing" as const, candidates: [] as TaxCodeEvidence[] };
    if (!input.documentDate)
      return { ...line, status: "date_required" as const, candidates: [] as TaxCodeEvidence[] };
    // A zero rate can mean exempt, zero-rated, outside scope, no tax or reverse charge.
    // The rate alone cannot safely select one of those accounting treatments.
    if (line.rateBps === 0)
      return {
        ...line,
        status: "treatment_required" as const,
        candidates: [] as TaxCodeEvidence[],
      };

    const candidates = input.codes
      .filter(
        (code) =>
          code.isActive &&
          (code.appliesTo === "purchases" || code.appliesTo === "both") &&
          code.rateBps === line.rateBps &&
          input.documentDate! >= code.effectiveFrom &&
          (!code.effectiveTo || input.documentDate! <= code.effectiveTo) &&
          (input.jurisdictionCode
            ? code.jurisdictionCode === input.jurisdictionCode
            : code.jurisdictionCode === null),
      )
      .sort((a, b) => a.code.localeCompare(b.code));
    if (!candidates.length) return { ...line, status: "no_matching_code" as const, candidates };
    const treatments = new Set(candidates.map((code) => code.treatment));
    const status =
      candidates.length === 1 && treatments.size === 1 ? "suggested" : "choice_required";
    return { ...line, status: status as "suggested" | "choice_required", candidates };
  });
}
