/** Original StreakBooks accounting extraction logic over pluggable OCR output. */
import type {
  AccountCandidate,
  DocumentKind,
  Evidence,
  Extracted,
  ExtractedLineItem,
  ExtractedStatementLine,
  IdpException,
  InvoiceExtraction,
  OcrEngine,
  OcrLine,
  OcrResult,
  SupplierProfile,
} from "./types";

const currencies: Record<string, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  INR: 2,
  AUD: 2,
  CAD: 2,
  NZD: 2,
  SGD: 2,
  AED: 2,
  SAR: 2,
  CHF: 2,
  ZAR: 2,
  HKD: 2,
  CNY: 2,
  MYR: 2,
  PHP: 2,
  THB: 2,
  PKR: 2,
  BDT: 2,
  NPR: 2,
  LKR: 2,
  BRL: 2,
  MXN: 2,
  TRY: 2,
  SEK: 2,
  NOK: 2,
  DKK: 2,
  PLN: 2,
  IDR: 2,
  NGN: 2,
  KES: 2,
  JPY: 0,
  KRW: 0,
  CLP: 0,
  VND: 0,
  BHD: 3,
  KWD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
  CLF: 4,
};
const currencySymbols: Record<string, string> = {
  "€": "EUR",
  "£": "GBP",
  "₹": "INR",
  "¥": "JPY",
};
// Rely on the runtime's ISO currency data when available. The curated table is a
// fallback for older runtimes; it also keeps extraction deterministic offline.
const intlCurrencyValues = Intl as typeof Intl & {
  supportedValuesOf?: (key: "currency") => string[];
};
const supportedCurrencyCodes = intlCurrencyValues.supportedValuesOf
  ? new Set(intlCurrencyValues.supportedValuesOf("currency"))
  : null;
const currencyFractionDigits = new Map<string, number>();

function fractionDigits(currency: string): number | null {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  if (currencyFractionDigits.has(currency)) return currencyFractionDigits.get(currency)!;
  if (
    supportedCurrencyCodes
      ? !supportedCurrencyCodes.has(currency) && currencies[currency] === undefined
      : currencies[currency] === undefined
  )
    return null;
  try {
    const digits: number | undefined = supportedCurrencyCodes
      ? supportedCurrencyCodes.has(currency)
        ? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
            .maximumFractionDigits
        : currencies[currency]!
      : currencies[currency]!;
    if (digits === undefined || !Number.isInteger(digits) || digits < 0 || digits > 4) return null;
    currencyFractionDigits.set(currency, digits);
    return digits;
  } catch {
    return null;
  }
}
const amountPattern =
  /(?:([A-Z]{3})\s*)?((-?\s*[$€£₹¥]?\s*\d[\d,.'’ ]*(?:[.,]\d{1,4})?\)?|\(\s*\d[\d,.'’ ]*(?:[.,]\d{1,4})?\s*\)))(?![\d.,]|\s*%)/;
const kindPatterns: Array<[DocumentKind, RegExp]> = [
  [
    "supplier_statement",
    /\b(statement of account|supplier statement|account statement|extrato de conta|extrato de fornecedor)\b/i,
  ],
  [
    "bank_statement",
    /\b(bank statement|account activity|transaction history|extrato bancário|extrato bancario)\b/i,
  ],
  [
    "purchase_order",
    /\b(purchase order|p\.?o\.\s*(?:no|number|#)|ordem de compra|nota de encomenda)\b/i,
  ],
  ["credit_note", /\b(credit note|credit memo|refund note|nota de crédito|nota de credito)\b/i],
  ["receipt", /\b(receipt|cash sale|thank you for your purchase|recibo|talão|talao)\b/i],
  [
    "sales_invoice",
    /\b(sales invoice|tax invoice to|bill to customer|fatura de venda|factura de venda)\b/i,
  ],
  ["bill", /\b(invoice|tax invoice|bill to|fatura|factura)\b/i],
];

function clamp(n: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
}
// Control characters in OCR payloads are untrusted input and must not be rendered as bidi controls.
function safeText(s: string): string {
  return (
    s
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
      .replace(/\r?\n/g, " ")
      .trim()
      .slice(0, 1000)
  );
}
function norm(s: string): string {
  return safeText(s)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
function lineEvidence(line: OcrLine, page: number, engines: string[]): Evidence {
  return {
    page,
    text: safeText(line.text),
    ...(line.region ? { region: line.region } : {}),
    engineIds: engines,
    ...(line.engineAgreement ? { engineAgreement: line.engineAgreement } : {}),
  };
}
function scoreEvidence(line: OcrLine): number {
  const words = line.words ?? [];
  return words.length
    ? words.reduce((sum, word) => sum + clamp(word.confidence), 0) / words.length
    : 0.58;
}
function extracted<T>(
  value: T,
  confidence: number,
  evidence: Evidence[],
  method: string,
): Extracted<T> {
  return { value, confidence: clamp(confidence), evidence, method };
}
function parseNumber(raw: string): number | null {
  let s = raw.replace(/[()$€£₹¥\s’']/g, "");
  const negative = s.startsWith("-") || (raw.includes("(") && raw.includes(")"));
  s = s.replace(/-/g, "");
  const comma = s.lastIndexOf(","),
    dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0)
    s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) {
    const decimals = s.length - comma - 1;
    s =
      decimals > 0 && decimals <= 4 ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}
function findAmount(line: string): { amount: number; currency?: string; raw: string } | null {
  const match = amountPattern.exec(line);
  if (!match?.[2]) return null;
  const value = parseNumber(match[2]);
  if (value === null) return null;
  const symbol = Object.entries(currencySymbols).find(([key]) => match[2]!.includes(key))?.[1];
  return {
    amount: value,
    ...(match[1] ? { currency: match[1] } : symbol ? { currency: symbol } : {}),
    raw: match[0],
  };
}
function money(
  amount: number,
  currency: string | undefined,
): { minor: number; currency: string } | null {
  if (!currency) return null;
  const digits = fractionDigits(currency);
  if (digits === null) return null;
  const minor = Math.round(amount * 10 ** digits);
  return Number.isSafeInteger(minor) && Math.abs(amount * 10 ** digits - minor) < 0.00001
    ? { minor, currency }
    : null;
}
function parseDate(line: string, preferDayFirst = false): string | null {
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(line);
  const dmy = /\b(\d{1,2})[/. -](\d{1,2})[/. -](20\d{2})\b/.exec(line);
  let y: number, m: number, d: number;
  if (iso) [, y, m, d] = [undefined, Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    y = Number(dmy[3]);
    // When both components can be a month and they differ, the source locale is
    // unknowable. Abstain instead of silently swapping day and month.
    if (first <= 12 && second <= 12 && first !== second && !preferDayFirst) return null;
    if (first > 12 && second > 12) return null;
    if (second > 12) [m, d] = [first, second];
    else [d, m] = [first, second];
  } else return null;
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m! - 1 && date.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    : null;
}
function candidateAfterLabel(
  lines: OcrLine[],
  re: RegExp,
  isValidCandidate: (value: string) => boolean = () => true,
): { value: string; line: OcrLine } | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const match = re.exec(line.text);
    if (!match) continue;
    const same = safeText(
      line.text.slice(match.index + match[0].length).replace(/^\s*[:#-]?\s*/, ""),
    );
    if (same.length > 1 && isValidCandidate(same)) return { value: same, line };
    const next = lines[i + 1];
    if (next && next.text.trim().length > 1) {
      const value = safeText(next.text);
      if (isValidCandidate(value)) return { value, line: next };
    }
  }
  return null;
}

/** Run independent OCR engines in parallel. Failures are isolated; all failures fail closed. */
export async function runOcrEnsemble(
  engines: OcrEngine[],
  input: { bytes: Uint8Array; mimeType: string; languageHints?: string[] },
): Promise<OcrResult[]> {
  if (!engines.length) throw new Error("Configure at least one self-hosted or local OCR engine.");
  const ids = new Set<string>();
  for (const engine of engines) {
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(engine.id) || ids.has(engine.id))
      throw new Error("OCR engine identifiers must be unique and safe.");
    ids.add(engine.id);
  }
  const results = await Promise.allSettled(engines.map((engine) => engine.recognize(input)));
  const successful = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!successful.length) throw new Error("All configured OCR engines failed.");
  return successful;
}

/** Deterministic extraction over normalized OCR lines; every suggestion carries page evidence. */
export function extractAccountingDocument(
  results: OcrResult[],
  profiles: SupplierProfile[] = [],
  options: { languageHints?: string[] } = {},
): InvoiceExtraction {
  if (!results.length) throw new Error("OCR output is required.");
  const dayFirst = (options.languageHints ?? []).some((language) =>
    ["deu", "fra", "ita", "nld", "por", "spa"].includes(language.toLowerCase()),
  );
  const all: Array<{ page: number; line: OcrLine; engines: string[] }> = [];
  for (const result of results)
    for (const page of result.pages)
      for (const line of page.lines) {
        const text = safeText(line.text);
        if (text)
          all.push({
            page: page.page,
            line: { ...line, text },
            engines: line.engineIds ?? [result.engine],
          });
      }
  const joined = all.map((x) => x.line.text).join("\n");
  const foundKind = kindPatterns.find(([, pattern]) => pattern.test(joined));
  const kind: Extracted<DocumentKind> = extracted(
    foundKind?.[0] ?? "unknown",
    foundKind ? 0.9 : 0.35,
    foundKind
      ? all
          .filter((x) => kindPatterns.some(([k, p]) => k === foundKind[0] && p.test(x.line.text)))
          .slice(0, 2)
          .map((x) => lineEvidence(x.line, x.page, x.engines))
      : [],
    "accounting-keyword-classifier",
  );
  const exceptions: IdpException[] = [];
  if (kind.value === "unknown")
    exceptions.push({
      code: "document_kind_unknown",
      severity: "review",
      message: "Document type needs human review.",
    });

  const supplierPattern =
    /\b(?:supplier|vendor|sold by|issued by|from|company(?: name)?|merchant(?: name)?|fornecedor|vendedor|emitido por|emitente|estabelecimento|comerciante|raz[aã]o social|nome comercial)\s*[:#-]?/i;
  const supplierLabelHit = candidateAfterLabel(
    all.map((item) => item.line),
    supplierPattern,
  );
  const supplierLabelValue = supplierLabelHit ? norm(supplierLabelHit.value) : "";
  const supplierEvidenceLines = supplierLabelHit
    ? all.filter((item) => item.line === supplierLabelHit.line)
    : all.slice(0, 8);
  const supplierCandidates = profiles
    .map((profile) => {
      const matches = [profile.displayName, ...profile.aliases].map((alias) => {
        const candidate = norm(alias);
        if (!candidate) return { score: 0, alias };
        let score = 0;
        for (const item of supplierEvidenceLines) {
          const line = norm(item.line.text);
          const exact = candidate === supplierLabelValue || candidate === line;
          const boundedPhrase =
            line === candidate ||
            line.startsWith(`${candidate} `) ||
            line.endsWith(` ${candidate}`) ||
            line.includes(` ${candidate} `);
          if (exact) score = Math.max(score, 1);
          else if (candidate.split(" ").length >= 2 && boundedPhrase)
            score = Math.max(score, Math.min(0.92, 0.76 + candidate.length / 100));
        }
        return { score, alias };
      });
      const best = matches.sort((left, right) => right.score - left.score)[0]!;
      return {
        profile,
        score: best.score,
        matchedAlias: best.alias,
        evidenceLine: supplierEvidenceLines.find((item) => {
          const line = norm(item.line.text);
          const candidate = norm(best.alias);
          return (
            candidate === supplierLabelValue ||
            candidate === line ||
            line.startsWith(`${candidate} `) ||
            line.endsWith(` ${candidate}`) ||
            line.includes(` ${candidate} `)
          );
        }),
      };
    })
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
  const distinctSupplierCandidatesById = new Map<string, (typeof supplierCandidates)[number]>();
  for (const candidate of supplierCandidates)
    if (!distinctSupplierCandidatesById.has(candidate.profile.supplierId))
      distinctSupplierCandidatesById.set(candidate.profile.supplierId, candidate);
  const distinctSupplierCandidates = [...distinctSupplierCandidatesById.values()];
  const bestSupplierCandidate = distinctSupplierCandidates[0];
  const secondSupplierCandidate = distinctSupplierCandidates[1];
  const supplierMatchAmbiguous = Boolean(
    bestSupplierCandidate &&
    secondSupplierCandidate &&
    secondSupplierCandidate.score >= 0.72 &&
    bestSupplierCandidate.score - secondSupplierCandidate.score < 0.12,
  );
  const supplierHit = supplierMatchAmbiguous ? undefined : bestSupplierCandidate;
  if (supplierMatchAmbiguous)
    exceptions.push({
      code: "supplier_match_ambiguous",
      severity: "review",
      message:
        "More than one supplier matches this document. Confirm the supplier before using supplier-specific defaults.",
      fields: ["supplier", "currency"],
    });
  let supplier: Extracted<string> | undefined;
  if (supplierHit && supplierHit.score > 0) {
    supplier = extracted(
      supplierHit.profile.displayName,
      supplierHit.score,
      supplierHit.evidenceLine
        ? [
            lineEvidence(
              supplierHit.evidenceLine.line,
              supplierHit.evidenceLine.page,
              supplierHit.evidenceLine.engines,
            ),
          ]
        : [],
      "tenant-supplier-alias",
    );
  } else {
    if (supplierLabelHit) {
      const x = all.find((v) => v.line === supplierLabelHit.line)!;
      supplier = extracted(
        supplierLabelHit.value,
        scoreEvidence(supplierLabelHit.line) * 0.78,
        [lineEvidence(supplierLabelHit.line, x.page, x.engines)],
        "supplier-label",
      );
    }
  }
  if (!supplier) {
    const headerLines = all.slice(0, 12);
    const firstPage = all.filter((item) => item.page === all[0]?.page).slice(0, 40);
    const legalEntity = firstPage.find(({ line }, index) => {
      const buyerContext = firstPage
        .slice(Math.max(0, index - 2), index + 1)
        .some(({ line: contextLine }) =>
          /\b(?:bill\s+to|sold\s+to|customer|client|buyer|faturado\s+a|comprador|cliente)\b/i.test(
            contextLine.text,
          ),
        );
      return (
        !buyerContext &&
        /\b(?:l\.?d\.?a\.?|unipessoal|s\.?a\.?|s\.?r\.?l\.?|s\.?l\.?|gmbh|sarl|bv|ltd\.?|limited|inc\.?|llc)\b/i.test(
          line.text,
        )
      );
    });
    const genericEntity = headerLines.find(({ line }) => {
      const text = line.text.trim();
      const words = text.match(/[\p{L}]{2,}/gu) ?? [];
      const digits = (text.match(/\d/gu) ?? []).length;
      return (
        text.length >= 5 &&
        text.length <= 100 &&
        words.length >= 2 &&
        digits / text.length < 0.2 &&
        !/\d.*\d|[$€£₹¥]|\s{2,}/u.test(text) &&
        !/\b(?:invoice|fatura|factura|receipt|recibo|tax|vat|iva|nif|tin|cif|date|data|total|subtotal|description|address|morada|street|rua|avenida|phone|tel|www|please|remit|payment|deliver|ship|bank|account)\b|[@:]/i.test(
          text,
        )
      );
    });
    const headerEntity = legalEntity ?? genericEntity;
    if (headerEntity) {
      const value = safeText(
        headerEntity.line.text.replace(/\s+(?:nif|vat|tin|cif)\b.*$/i, "").trim(),
      );
      if (value.length > 2 && value.length <= 120) {
        const verifiedEntity = Boolean(legalEntity);
        supplier = extracted(
          value,
          scoreEvidence(headerEntity.line) * (verifiedEntity ? 0.62 : 0.45),
          [lineEvidence(headerEntity.line, headerEntity.page, headerEntity.engines)],
          verifiedEntity ? "document-entity-header" : "document-header-candidate",
        );
        if (!verifiedEntity)
          exceptions.push({
            code: "supplier_header_candidate_unverified",
            severity: "review",
            message:
              "The supplier suggestion came from an unlabelled document header and needs confirmation.",
            fields: ["supplier"],
          });
      }
    }
  }
  const customerHit =
    kind.value === "sales_invoice"
      ? candidateAfterLabel(
          all.map((x) => x.line),
          /\b(?:bill\s+to|sold\s+to|invoice\s+to|customer(?:\s+name)?)\s*[:#-]?/i,
        )
      : null;
  const customer = customerHit
    ? (() => {
        const x = all.find((value) => value.line === customerHit.line)!;
        return extracted(
          customerHit.value,
          scoreEvidence(customerHit.line) * 0.78,
          [lineEvidence(customerHit.line, x.page, x.engines)],
          "customer-label",
        );
      })()
    : undefined;
  if (kind.value === "sales_invoice" && !customer)
    exceptions.push({
      code: "sales_invoice_customer_missing",
      severity: "review",
      message:
        "A billed customer could not be identified. Review the customer before matching this invoice.",
      fields: ["customer"],
    });
  const referenceLines = all.map((x) => x.line);
  const hasReferenceIdentifier = (value: string) =>
    (value.match(/\b[\p{L}\d][\p{L}\d./_-]{2,}\b/gu) ?? []).some(
      (token) =>
        /\d/u.test(token) &&
        (/[\p{L}]/u.test(token) || token.replace(/\D/gu, "").length >= 3) &&
        !/^\d{1,4}[./-]\d{1,2}[./-]\d{2,4}$/u.test(token),
    );
  const explicitRefHit = candidateAfterLabel(
    referenceLines,
    /\b(?:(?:invoice|tax invoice|bill|credit note|reference|fatura|factura|documento|nota de crédito|nota de credito)\s*(?:(?:da|de|do)\s*)?(?:number|no\.?|#|ref\.?|id|número|numero|n[.º°]?\s*[º°]?)|(?:n[.º°]?\s*[º°]?\s*(?:(?:da|de|do)\s*)?(?:invoice|fatura|factura|documento|reference)))\s*[:#-]?/i,
    hasReferenceIdentifier,
  );
  const looseRefHit = explicitRefHit
    ? null
    : candidateAfterLabel(
        referenceLines,
        /\b(?:invoice|tax invoice|bill|credit note|reference|fatura|factura|documento|nota de crédito|nota de credito)\b\s*(?:(?:(?:da|de|do)\s*)?(?:n[.º°]?\s*[º°]?|no\.?|number|ref\.?)\s*)?[:#-]?\s*/i,
        hasReferenceIdentifier,
      );
  const refHit =
    explicitRefHit && hasReferenceIdentifier(explicitRefHit.value)
      ? explicitRefHit
      : looseRefHit && hasReferenceIdentifier(looseRefHit.value)
        ? looseRefHit
        : null;
  const reference = refHit
    ? (() => {
        const x = all.find((v) => v.line === refHit.line)!;
        const v = refHit.value.split(/\s{2,}|\s+(?:date|amount|total)\b/i)[0]!.slice(0, 120);
        return extracted(
          v,
          scoreEvidence(refHit.line) * 0.86,
          [lineEvidence(refHit.line, x.page, x.engines)],
          "reference-label",
        );
      })()
    : undefined;
  const dateCandidates = all.flatMap((x) => {
    const date = parseDate(x.line.text, dayFirst);
    return date ? [{ ...x, date }] : [];
  });
  const ambiguousDateLines = dayFirst
    ? []
    : all.filter((x) => {
        const match = /\b(\d{1,2})[/. -](\d{1,2})[/. -](20\d{2})\b/.exec(x.line.text);
        if (!match) return false;
        const first = Number(match[1]);
        const second = Number(match[2]);
        return first >= 1 && first <= 12 && second >= 1 && second <= 12 && first !== second;
      });
  if (ambiguousDateLines.length)
    exceptions.push({
      code: "date_order_ambiguous",
      severity: "review",
      message:
        "A numeric date could mean day/month or month/day. Confirm it using the document's locale before saving.",
      fields: ["issueDate", "dueDate"],
    });
  const issueLine = dateCandidates.find(
    (x) =>
      /\b(invoice date|issue date|date|data|emissão|emissao)\b/i.test(x.line.text) &&
      !/\b(due date|payment due|data de vencimento|vencimento)\b/i.test(x.line.text),
  );
  const dueLine = dateCandidates.find((x) =>
    /\b(due date|payment due|data de vencimento|vencimento)\b/i.test(x.line.text),
  );
  const unlabelledIssueDate = dateCandidates.find(
    (x) => !/\b(due date|payment due|data de vencimento|vencimento)\b/i.test(x.line.text),
  );
  const issueDate =
    (issueLine ?? unlabelledIssueDate)
      ? extracted(
          (issueLine ?? unlabelledIssueDate)!.date,
          scoreEvidence((issueLine ?? unlabelledIssueDate)!.line) * 0.9,
          [
            lineEvidence(
              (issueLine ?? unlabelledIssueDate)!.line,
              (issueLine ?? unlabelledIssueDate)!.page,
              (issueLine ?? unlabelledIssueDate)!.engines,
            ),
          ],
          "date-label",
        )
      : undefined;
  const dueDate = dueLine
    ? extracted(
        dueLine.date,
        scoreEvidence(dueLine.line) * 0.9,
        [lineEvidence(dueLine.line, dueLine.page, dueLine.engines)],
        "date-label",
      )
    : undefined;
  if (issueDate && dueDate && dueDate.value < issueDate.value)
    exceptions.push({
      code: "due_before_issue",
      severity: "review",
      message: "Due date is earlier than the issue date.",
      fields: ["issueDate", "dueDate"],
    });

  const currencyHit = [...joined.matchAll(/\b([A-Z]{3})\b/g)].find((hit) =>
    fractionDigits(hit[1]!),
  );
  const symbolHit = Object.keys(currencySymbols).find((s) => joined.includes(s));
  const currency =
    supplierHit?.profile.currency ??
    currencyHit?.[1] ??
    (symbolHit ? currencySymbols[symbolHit] : undefined);
  const currencyLine = currency
    ? all.find(
        (x) => x.line.text.includes(currency) || (symbolHit && x.line.text.includes(symbolHit)),
      )
    : undefined;
  const currencyField = currency
    ? extracted(
        currency,
        currencyHit || symbolHit ? 0.92 : 0.76,
        currencyLine
          ? [lineEvidence(currencyLine.line, currencyLine.page, currencyLine.engines)]
          : [],
        supplierHit?.profile.currency === currency ? "supplier-history" : "currency-recognition",
      )
    : undefined;

  const amounts = all.flatMap((x) => {
    const a = findAmount(x.line.text);
    return a ? [{ ...x, ...a }] : [];
  });
  const totalHit = amounts.find(
    (x) =>
      /\b(grand total|invoice total|total due|amount due|total|total a pagar|valor total|total da fatura|total da factura|total c\s*\/?\s*iva|montante total|importe total)\b/i.test(
        x.line.text,
      ) && !/\b(subtotal|tax total|total tax|total de iva|total iva)\b/i.test(x.line.text),
  );
  const subtotalHit = amounts.find((x) =>
    /\b(subtotal|net total|taxable amount|valor sem iva|base tributável|base tributavel)\b/i.test(
      x.line.text,
    ),
  );
  const taxHit =
    amounts.find((x) =>
      /\b(total tax|tax total|vat amount|gst amount|total (?:de )?iva|iva total|valor do iva|imposto total|iva inclu[ií]do|iva liquidado|tax amount)\b/i.test(
        x.line.text,
      ),
    ) ??
    amounts.find(
      (x) =>
        /\b(?:iva|vat|gst|sales tax|tax|imposto)\b/i.test(x.line.text) &&
        !/\b(?:grand total|invoice total|total due|amount due|subtotal|total a pagar|valor total|montante total)\b/i.test(
          x.line.text,
        ),
    );
  function amountField(
    hit: (typeof amounts)[number] | undefined,
  ): Extracted<{ minor: number; currency: string }> | undefined {
    if (!hit) return;
    const code = hit.currency ?? currency;
    const m = money(hit.amount, code);
    if (!m) {
      exceptions.push({
        code: "amount_currency_unresolved",
        severity: "review",
        message:
          "An amount was found but its currency or minor-unit precision could not be verified.",
      });
      return;
    }
    return extracted(
      m,
      scoreEvidence(hit.line) * 0.9,
      [lineEvidence(hit.line, hit.page, hit.engines)],
      "labelled-total",
    );
  }
  const total = amountField(totalHit),
    subtotal = amountField(subtotalHit),
    taxTotal = amountField(taxHit);
  const taxRates: Extracted<number>[] = [];
  for (const x of all)
    for (const m of x.line.text.matchAll(
      /\b(?:GST|VAT|IVA|sales tax|tax|imposto)\s*(?:@|rate)?\s*[:=]?\s*(\d{1,2}(?:[.,]\d+)?)\s*%/gi,
    )) {
      const value = Number(m[1]!.replace(",", "."));
      if (value >= 0 && value <= 100 && !taxRates.some((t) => t.value === value))
        taxRates.push(
          extracted(
            value,
            scoreEvidence(x.line) * 0.86,
            [lineEvidence(x.line, x.page, x.engines)],
            "tax-rate-label",
          ),
        );
    }
  if (taxRates.length > 1)
    exceptions.push({
      code: "multiple_tax_rates",
      severity: "info",
      message: "Multiple tax rates were detected. Review the line-level allocation.",
    });

  const lineItems: ExtractedLineItem[] = [];
  for (const x of all) {
    if (!/\s{2,}|\t/.test(x.line.text)) continue;
    if (/\b(description|quantity|qty|unit price|amount|subtotal|total|tax)\b/i.test(x.line.text))
      continue;
    const columns = x.line.text
      .split(/\t+|\s{2,}/)
      .map((v) => v.trim())
      .filter(Boolean);
    if (columns.length < 2) continue;
    const parsed = columns.map((v) => ({ text: v, amount: findAmount(v) })).filter((v) => v.amount);
    const description = columns.find((v) => !findAmount(v) && !/^\d+(?:[.,]\d+)?$/.test(v));
    if (!description || !parsed.length || /\b(?:invoice|tax invoice|bill to)\b/i.test(description))
      continue;
    const evidence = [lineEvidence(x.line, x.page, x.engines)];
    const nums = parsed.map((v) => v.amount!.amount);
    const curr = parsed.map((v) => v.amount!.currency).find(Boolean) ?? currency;
    const last = nums.at(-1)!;
    const lineMoney = money(last, curr);
    if (!lineMoney) continue;
    const qtyVal = columns
      .map((v) => parseNumber(v))
      .find((v) => v !== null && v > 0 && v <= 1_000_000);
    const qty =
      qtyVal === undefined
        ? undefined
        : extracted(qtyVal!, scoreEvidence(x.line) * 0.72, evidence, "table-column");
    const unitPriceAmount = parsed.length > 1 ? parsed.at(-2)?.amount : undefined;
    const unitPriceMoney = unitPriceAmount
      ? money(unitPriceAmount.amount, unitPriceAmount.currency ?? currency)
      : null;
    lineItems.push({
      description: extracted(
        description.slice(0, 300),
        scoreEvidence(x.line) * 0.78,
        evidence,
        "table-row",
      ),
      ...(qty ? { quantity: qty } : {}),
      ...(unitPriceMoney
        ? {
            unitPrice: extracted(
              unitPriceMoney,
              scoreEvidence(x.line) * 0.7,
              evidence,
              "table-row",
            ),
          }
        : {}),
      gross: extracted(lineMoney, scoreEvidence(x.line) * 0.68, evidence, "table-row"),
    });
  }
  if (!supplier)
    exceptions.push({
      code: "supplier_unresolved",
      severity: "review",
      message: "Supplier could not be matched confidently.",
      fields: ["supplier"],
    });
  if (!reference)
    exceptions.push({
      code: "reference_missing",
      severity: "review",
      message: "Invoice reference was not found.",
      fields: ["reference"],
    });
  if (!total)
    exceptions.push({
      code: "total_unresolved",
      severity: "review",
      message: "A verified document total was not found.",
      fields: ["total"],
    });
  if (
    total &&
    subtotal &&
    taxTotal &&
    subtotal.value.currency === taxTotal.value.currency &&
    total.value.currency === subtotal.value.currency
  ) {
    const delta = total.value.minor - subtotal.value.minor - taxTotal.value.minor;
    if (Math.abs(delta) > 2)
      exceptions.push({
        code: "totals_do_not_balance",
        severity: "block",
        message: `Subtotal plus tax differs from total by ${delta} minor units.`,
        fields: ["subtotal", "taxTotal", "total"],
      });
  }
  if (
    total &&
    lineItems.length &&
    lineItems.every((item) => item.gross?.value.currency === total.value.currency)
  ) {
    const lineSum = lineItems.reduce((sum, item) => sum + (item.gross?.value.minor ?? 0), 0);
    if (Math.abs(lineSum - total.value.minor) > 2)
      exceptions.push({
        code: "line_items_do_not_balance",
        severity: "review",
        message: "Extracted line totals do not add up to the document total.",
        fields: ["lineItems", "total"],
      });
  }
  const fields: InvoiceExtraction["fields"] = {};
  for (const [key, value] of Object.entries({
    supplier,
    customer,
    reference,
    issueDate,
    dueDate,
    currency: currencyField,
    subtotal,
    taxTotal,
    total,
  }))
    if (value) fields[key] = value;
  return {
    kind,
    ...(supplier ? { supplier } : {}),
    ...(customer ? { customer } : {}),
    ...(reference ? { reference } : {}),
    ...(issueDate ? { issueDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(currencyField ? { currency: currencyField } : {}),
    ...(subtotal ? { subtotal } : {}),
    ...(taxTotal ? { taxTotal } : {}),
    ...(total ? { total } : {}),
    taxRates,
    lineItems,
    fields,
    exceptions,
    engines: results.map((r) => ({
      id: r.engine,
      ...(r.elapsedMs === undefined ? {} : { elapsedMs: r.elapsedMs }),
    })),
  };
}

/** Preserve OCR confidence and report independent-engine agreement as separate evidence. */
export function consensusOcr(results: OcrResult[]): OcrResult {
  const engineCount = new Set(results.map((result) => result.engine)).size;
  const byPage = new Map<number, Map<string, Array<{ line: OcrLine; engine: string }>>>();
  for (const result of results)
    for (const page of result.pages)
      for (const line of page.lines) {
        const key = norm(line.text);
        if (!key) continue;
        const pageLines = byPage.get(page.page) ?? new Map();
        byPage.set(page.page, pageLines);
        const entries = pageLines.get(key) ?? [];
        entries.push({ line, engine: result.engine });
        pageLines.set(key, entries);
      }
  const pages = [...byPage.entries()]
    .sort(([a], [b]) => a - b)
    .map(([page, values]) => ({
      page,
      lines: [...values.values()].map((items) => {
        const perEngine = new Map<string, OcrLine>();
        for (const item of items) {
          const previous = perEngine.get(item.engine);
          if (!previous || scoreEvidence(item.line) > scoreEvidence(previous))
            perEngine.set(item.engine, item.line);
        }
        const best = [...perEngine.entries()]
          .map(([engine, line]) => ({ engine, line }))
          .sort((a, b) => scoreEvidence(b.line) - scoreEvidence(a.line))[0]!;
        const engineIds = [...perEngine.keys()];
        return {
          ...best.line,
          engineIds,
          engineAgreement: { agreeingEngineCount: engineIds.length, engineCount },
          words: best.line.words ?? [
            { text: best.line.text, confidence: scoreEvidence(best.line) },
          ],
        };
      }),
    }));
  return { engine: `streakbooks-consensus/${results.map((r) => r.engine).join("+")}`, pages };
}

/** Transparent vendor-history GL ranking. Callers must keep profiles tenant-scoped. */
export function predictAccounts(
  profile: SupplierProfile | undefined,
  description: string,
  accounts: Array<{ id: string; label: string }>,
): AccountCandidate[] {
  if (!profile?.glHistory?.length) return [];
  const tokens = new Set(
    norm(description)
      .split(" ")
      .filter((v) => v.length > 2),
  );
  const total = profile.glHistory.reduce((s, h) => s + h.acceptedCount, 0) || 1;
  return accounts
    .map((account) => {
      const history = profile.glHistory!.filter((h) => h.accountId === account.id);
      const count = history.reduce((s, h) => s + h.acceptedCount, 0);
      const overlap = history.reduce(
        (s, h) =>
          s +
          [...tokens].filter((t) => norm(h.description).split(" ").includes(t)).length *
            h.acceptedCount,
        0,
      );
      const reasons = [
        ...(count ? [`${count} prior approved coding(s) for this supplier`] : []),
        ...(overlap ? [`${overlap} description-token matches`] : []),
      ];
      return {
        accountId: account.id,
        label: account.label,
        acceptedCount: count,
        reasons,
        confidence: clamp((count / total) * 0.82 + Math.min(0.18, overlap * 0.03)),
      };
    })
    .filter((v) => v.acceptedCount > 0)
    .sort((a, b) => b.confidence - a.confidence || a.label.localeCompare(b.label));
}

export function suggestSupplierAccounts(input: {
  supplierName: string;
  suppliers: Array<{ supplierId: string; displayName: string; aliases?: string[] }>;
  glHistory: Array<{ supplierId: string; accountId: string; description: string }>;
  descriptions: string[];
  accounts: Array<{ id: string; label: string }>;
}) {
  const ranked = matchSupplier(
    input.supplierName,
    input.suppliers.map((supplier) => ({
      supplierId: supplier.supplierId,
      displayName: supplier.displayName,
      aliases: supplier.aliases ?? [],
      glHistory: [],
    })),
  );
  const bySupplier = new Map<
    string,
    { supplier: (typeof input.suppliers)[number]; confidence: number }
  >();
  for (const match of ranked) {
    const previous = bySupplier.get(match.profile.supplierId);
    if (!previous || match.confidence > previous.confidence)
      bySupplier.set(match.profile.supplierId, {
        supplier: input.suppliers.find((item) => item.supplierId === match.profile.supplierId)!,
        confidence: match.confidence,
      });
  }
  const candidates = [...bySupplier.values()].sort((a, b) => b.confidence - a.confidence);
  const best = candidates[0];
  const second = candidates[1];
  const ambiguous = Boolean(
    second && second.confidence >= 0.72 && best && best.confidence - second.confidence < 0.12,
  );
  if (!best || best.confidence < 0.84 || ambiguous)
    return {
      supplier: null,
      lines: input.descriptions.map((description) => ({ description, candidates: [] })),
    };

  const glHistory = input.glHistory
    .filter((item) => item.supplierId === best.supplier.supplierId)
    .map((item) => ({
      accountId: item.accountId,
      description: item.description,
      acceptedCount: 1,
    }));
  const profile: SupplierProfile = {
    supplierId: best.supplier.supplierId,
    displayName: best.supplier.displayName,
    aliases: best.supplier.aliases ?? [],
    glHistory,
  };
  return {
    supplier: {
      supplierId: best.supplier.supplierId,
      displayName: best.supplier.displayName,
      confidence: best.confidence,
    },
    lines: input.descriptions.map((description) => ({
      description,
      candidates: predictAccounts(profile, description, input.accounts).slice(0, 3),
    })),
  };
}

/** Use supplier names saved in this company only after repeated acceptance and a clear OCR match. */
export function applyLearnedSupplierMemory(
  extraction: InvoiceExtraction,
  acceptedNames: string[],
): InvoiceExtraction {
  const current = extraction.supplier;
  if (!current) return extraction;
  const normalize = (value: string) => norm(value).replace(/\s+/g, " ");
  const groups = new Map<string, { value: string; count: number }>();
  for (const value of acceptedNames) {
    const key = normalize(value);
    if (!key || value.length > 160) continue;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { value, count: 1 });
  }
  const source = normalize(current.value);
  if (!source) return extraction;
  const similarity = (left: string, right: string) => {
    const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let row = 1; row <= left.length; row++) {
      const currentRow = [row];
      for (let column = 1; column <= right.length; column++) {
        currentRow[column] = Math.min(
          currentRow[column - 1]! + 1,
          previous[column]! + 1,
          previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
        );
      }
      for (let column = 0; column <= right.length; column++) previous[column] = currentRow[column]!;
    }
    return 1 - previous[right.length]! / Math.max(left.length, right.length, 1);
  };
  const ranked = [...groups.entries()]
    .filter(([key, group]) => group.count >= 2 && key !== source)
    .map(([key, group]) => ({ ...group, similarity: similarity(source, key) }))
    .sort(
      (left, right) => right.similarity - left.similarity || left.value.localeCompare(right.value),
    );
  const best = ranked[0];
  const second = ranked[1];
  if (!best || best.similarity < 0.92 || best.similarity - (second?.similarity ?? 0) < 0.08)
    return extraction;
  const supplier = {
    ...current,
    value: best.value,
    confidence: Math.min(current.confidence, 0.82),
    method: "tenant-reviewed-supplier-memory",
  };
  return {
    ...extraction,
    supplier,
    fields: { ...extraction.fields, supplier },
    exceptions: [
      ...extraction.exceptions,
      {
        code: "supplier_memory_applied",
        severity: "info",
        message:
          "Supplier text matched a repeatedly accepted supplier name in this organisation. Verify it against the highlighted source text.",
        fields: ["supplier"],
      },
    ],
  };
}

/** Privacy-first, tenant-scoped correction aggregation. Persist through the caller's RLS boundary. */
export function applyCorrection<
  T extends {
    companyId: string;
    supplierId: string;
    field: string;
    value: string;
    acceptedCount: number;
  },
>(
  current: T[],
  event: { companyId: string; supplierId: string; field: string; value: string },
): T[] {
  const found = current.find(
    (x) =>
      x.companyId === event.companyId &&
      x.supplierId === event.supplierId &&
      x.field === event.field &&
      x.value === event.value,
  );
  if (found)
    return current.map((x) => (x === found ? { ...x, acceptedCount: x.acceptedCount + 1 } : x));
  return [...current, { ...event, acceptedCount: 1 } as T];
}

export function matchSupplier(
  name: string,
  profiles: SupplierProfile[],
): Array<{ profile: SupplierProfile; confidence: number; matchedAlias: string }> {
  const query = norm(name);
  return profiles
    .flatMap((profile) =>
      [profile.displayName, ...profile.aliases]
        .map((alias) => {
          const candidate = norm(alias);
          const exact = query === candidate;
          const contained = query.includes(candidate) || candidate.includes(query);
          const q = new Set(query.split(" ")),
            c = new Set(candidate.split(" "));
          const overlap =
            [...q].filter((token) => c.has(token)).length / Math.max(1, new Set([...q, ...c]).size);
          return {
            profile,
            confidence: exact ? 1 : contained ? 0.84 : overlap * 0.78,
            matchedAlias: alias,
          };
        })
        .filter((x) => x.confidence >= 0.55),
    )
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

/** Extract dated bank/supplier statement rows from OCR table lines; this never posts transactions. */
export function extractStatementLines(
  results: OcrResult[],
  currency: string,
): ExtractedStatementLine[] {
  if (fractionDigits(currency) === null) return [];
  const rows: ExtractedStatementLine[] = [];
  for (const result of results) {
    for (const page of result.pages) {
      for (const line of page.lines) {
        const date = parseDate(line.text);
        if (
          !date ||
          /\b(opening balance|closing balance|brought forward|carried forward)\b/i.test(line.text)
        )
          continue;
        const columns = line.text
          .split(/\t+|\s{2,}/)
          .map((value) => value.trim())
          .filter(Boolean);
        if (columns.length < 3) continue;
        const amountColumns = columns
          .filter((value) => parseDate(value) !== date)
          .map((value) => ({ value, amount: findAmount(value) }))
          .filter((value) => value.amount);
        if (!amountColumns.length) continue;
        const dateColumn = columns.find((value) => parseDate(value) === date) ?? columns[0]!;
        const description = columns.find((value) => value !== dateColumn && !findAmount(value));
        if (!description) continue;
        const evidence = [lineEvidence(line, page.page, [result.engine])];
        const amounts = amountColumns.flatMap(({ value, amount }) => {
          if (!amount) return [];
          const parsed = money(Math.abs(amount.amount), amount.currency ?? currency);
          return parsed ? [{ value, amount: parsed }] : [];
        });
        if (!amounts.length) continue;
        const amount = amounts[0]!;
        const signed =
          amountColumns.find((item) => item.value === amount.value)?.amount?.amount ?? 0;
        const reference = columns.find((value) =>
          /^(?:ref(?:erence)?|invoice|doc(?:ument)?)[-:#]?\s*\w[\w/-]{1,50}$/i.test(value),
        );
        rows.push({
          date: extracted(date, scoreEvidence(line) * 0.85, evidence, "statement-date"),
          description: extracted(
            description.slice(0, 300),
            scoreEvidence(line) * 0.7,
            evidence,
            "statement-table",
          ),
          ...(reference
            ? {
                reference: extracted(
                  reference,
                  scoreEvidence(line) * 0.68,
                  evidence,
                  "statement-reference",
                ),
              }
            : {}),
          ...(signed < 0
            ? {
                debit: extracted(
                  amount.amount,
                  scoreEvidence(line) * 0.62,
                  evidence,
                  "statement-table",
                ),
              }
            : {
                credit: extracted(
                  amount.amount,
                  scoreEvidence(line) * 0.62,
                  evidence,
                  "statement-table",
                ),
              }),
          ...(amounts.length > 1
            ? {
                balance: extracted(
                  amounts.at(-1)!.amount,
                  scoreEvidence(line) * 0.58,
                  evidence,
                  "statement-table",
                ),
              }
            : {}),
        });
      }
    }
  }
  return rows;
}

export function findDuplicates<
  T extends {
    documentId: string;
    supplierId?: string;
    reference?: string;
    totalMinor?: number;
    currency?: string;
    date?: string;
    contentHash?: string;
  },
>(candidate: T, corpus: T[]) {
  return corpus
    .filter((other) => other.documentId !== candidate.documentId)
    .map((other) => {
      const reasons: string[] = [];
      if (candidate.contentHash && candidate.contentHash === other.contentHash)
        reasons.push("identical_file");
      if (
        candidate.supplierId &&
        candidate.supplierId === other.supplierId &&
        candidate.reference &&
        other.reference &&
        norm(candidate.reference) === norm(other.reference)
      )
        reasons.push("supplier_reference");
      if (
        candidate.supplierId &&
        candidate.supplierId === other.supplierId &&
        candidate.totalMinor !== undefined &&
        candidate.totalMinor === other.totalMinor &&
        candidate.currency === other.currency &&
        candidate.date === other.date
      )
        reasons.push("supplier_amount_date");
      return {
        documentId: other.documentId,
        reasons,
        confidence: reasons.includes("identical_file")
          ? 1
          : reasons.includes("supplier_reference")
            ? 0.98
            : reasons.includes("supplier_amount_date")
              ? 0.86
              : 0,
      };
    })
    .filter((x) => x.reasons.length)
    .sort((a, b) => b.confidence - a.confidence);
}

export type MatchLine = { key: string; quantity: number; unitPriceMinor: number; currency: string };

const MAX_FUZZY_LINE_PAIRS = 100_000;
type DescriptionFeatures = { normalized: string; tokens: Set<string>; grams: Set<string> };

function descriptionFeatures(value: string): DescriptionFeatures {
  const normalized = norm(value);
  return {
    normalized,
    tokens: new Set(normalized.split(" ").filter(Boolean)),
    grams: new Set(
      Array.from({ length: Math.max(0, normalized.length - 2) }, (_, index) =>
        normalized.slice(index, index + 3),
      ),
    ),
  };
}

function descriptionSimilarity(left: DescriptionFeatures, right: DescriptionFeatures): number {
  if (!left.normalized || !right.normalized) return 0;
  if (left.normalized === right.normalized) return 1;
  let sharedTokens = 0;
  for (const token of left.tokens) if (right.tokens.has(token)) sharedTokens++;
  const tokenDice = (2 * sharedTokens) / (left.tokens.size + right.tokens.size);
  let sharedGrams = 0;
  for (const gram of left.grams) if (right.grams.has(gram)) sharedGrams++;
  const gramDice =
    left.grams.size + right.grams.size
      ? (2 * sharedGrams) / (left.grams.size + right.grams.size)
      : 0;
  return Math.max(tokenDice, gramDice * 0.9);
}

export function matchPurchaseOrder(input: {
  invoice: MatchLine[];
  order: MatchLine[];
  receipts?: MatchLine[];
  quantityTolerance?: number;
  amountToleranceMinor?: number;
}) {
  const qTolerance = input.quantityTolerance ?? 0,
    aTolerance = input.amountToleranceMinor ?? 0;
  const fuzzyLimitReached = input.invoice.length * input.order.length > MAX_FUZZY_LINE_PAIRS;
  const invoiceFeatures = fuzzyLimitReached
    ? []
    : input.invoice.map((line) => descriptionFeatures(line.key));
  const orderFeatures = fuzzyLimitReached
    ? []
    : input.order.map((line) => descriptionFeatures(line.key));
  const candidates = input.invoice.flatMap((invoice, invoiceIndex) =>
    input.order.flatMap((order, orderIndex) => {
      const sameDescription = norm(invoice.key) === norm(order.key);
      const similarity = fuzzyLimitReached
        ? sameDescription
          ? 1
          : 0
        : descriptionSimilarity(invoiceFeatures[invoiceIndex]!, orderFeatures[orderIndex]!);
      const sameCurrency = invoice.currency === order.currency;
      const priceDiff = sameCurrency
        ? Math.abs(invoice.unitPriceMinor - order.unitPriceMinor)
        : Number.MAX_SAFE_INTEGER;
      const priceAgrees = priceDiff <= aTolerance;
      if (fuzzyLimitReached ? !sameDescription : similarity < 0.6) return [];
      return [
        {
          invoiceIndex,
          orderIndex,
          similarity,
          priceDiff,
          score: similarity * 0.9 + (priceAgrees ? 0.1 : 0),
        },
      ];
    }),
  );
  // Assign strongest pairs first so an ambiguous short description cannot take a
  // purchase-order line that is a much better match for a more specific invoice line.
  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      right.similarity - left.similarity ||
      left.priceDiff - right.priceDiff ||
      left.invoiceIndex - right.invoiceIndex ||
      left.orderIndex - right.orderIndex,
  );
  const orderByInvoice = new Map<number, (typeof candidates)[number]>();
  const usedOrders = new Set<number>();
  for (const candidate of candidates) {
    if (orderByInvoice.has(candidate.invoiceIndex) || usedOrders.has(candidate.orderIndex))
      continue;
    orderByInvoice.set(candidate.invoiceIndex, candidate);
    usedOrders.add(candidate.orderIndex);
  }
  const lines = input.invoice.map((invoice, invoiceIndex) => {
    const assignment = orderByInvoice.get(invoiceIndex);
    const orderIndex = assignment?.orderIndex ?? -1;
    const order = orderIndex >= 0 ? input.order[orderIndex] : undefined;
    const receipt = orderIndex >= 0 ? input.receipts?.[orderIndex] : undefined;
    // Compare unit price, not extended totals: an invoice can legitimately bill
    // only part of the remaining PO quantity while retaining the contracted rate.
    const amountDiff =
      order && order.currency === invoice.currency
        ? invoice.unitPriceMinor - order.unitPriceMinor
        : Number.MAX_SAFE_INTEGER;
    const quantityOk = Boolean(order && invoice.quantity <= order.quantity + qTolerance);
    const amountOk = Boolean(order && Math.abs(amountDiff) <= aTolerance);
    const receiptOk =
      !input.receipts || Boolean(receipt && invoice.quantity <= receipt.quantity + qTolerance);
    return {
      key: invoice.key,
      orderFound: Boolean(order),
      descriptionSimilarity: assignment?.similarity ?? 0,
      receiptFound: input.receipts ? Boolean(receipt) : undefined,
      quantityOk,
      amountOk,
      receiptOk,
      matched: quantityOk && amountOk && receiptOk,
      amountDiffMinor: order ? amountDiff : undefined,
    };
  });
  const incomplete = fuzzyLimitReached && lines.some((line) => !line.orderFound);
  return {
    mode: input.receipts ? ("three_way" as const) : ("two_way" as const),
    matched: lines.every((x) => x.matched) && !incomplete,
    incomplete,
    lines,
    exceptions: lines
      .filter((x) => !x.matched)
      .map((x) => ({
        code: !x.orderFound
          ? "po_line_missing"
          : !x.receiptOk
            ? "receipt_quantity_mismatch"
            : !x.quantityOk
              ? "po_quantity_exceeded"
              : "po_price_mismatch",
        key: x.key,
      }))
      .concat(
        incomplete ? [{ code: "po_fuzzy_limit_reached", key: "Purchase-order line scan" }] : [],
      ),
  };
}

export type PurchaseOrderMatchEvidence = {
  id: string;
  orderNumber: string | null;
  supplierName: string;
  currency: string;
  totalMinor: number;
  orderDate: string;
  status: string;
  supplierConfidence: number;
  lines: Array<{
    description: string;
    quantity: number;
    quantityReceived?: number;
    quantityBilled?: number;
    unitPriceMinor: number;
  }>;
};

export type PurchaseOrderMatchAdvice = {
  order: Omit<PurchaseOrderMatchEvidence, "supplierConfidence">;
  mode: "two_way" | "three_way";
  status: "pass" | "fail" | "incomplete";
  supplierConfidence: number;
  matchedLines: number;
  invoiceLines: number;
  exceptions: string[];
};

/** Compare extracted bill lines to approved/sent order evidence without linking or posting records. */
export function advisePurchaseOrderMatches(input: {
  supplierName: string;
  currency: string;
  invoice: MatchLine[];
  threeWayRequired: boolean;
  receiptQuantitiesAvailable: boolean;
  orders: PurchaseOrderMatchEvidence[];
}): PurchaseOrderMatchAdvice[] {
  if (!input.supplierName || !input.currency || input.invoice.length === 0) return [];
  return input.orders
    .filter(
      (order) =>
        order.currency === input.currency &&
        order.supplierConfidence >= 0.55 &&
        order.lines.length > 0,
    )
    .map((order) => {
      const orderLines = order.lines.flatMap((line) => {
        const quantity = Math.max(0, line.quantity - (line.quantityBilled ?? 0));
        if (quantity <= 0) return [];
        return [
          {
            key: line.description,
            quantity,
            unitPriceMinor: line.unitPriceMinor,
            currency: order.currency,
          },
        ];
      });
      const receipts = input.threeWayRequired
        ? order.lines.flatMap((line) => {
            const quantity = input.receiptQuantitiesAvailable
              ? Math.max(0, (line.quantityReceived ?? 0) - (line.quantityBilled ?? 0))
              : 0;
            const remainingOrderQuantity = Math.max(0, line.quantity - (line.quantityBilled ?? 0));
            if (remainingOrderQuantity <= 0) return [];
            return [
              {
                key: line.description,
                quantity,
                unitPriceMinor: line.unitPriceMinor,
                currency: order.currency,
              },
            ];
          })
        : undefined;
      const comparison = matchPurchaseOrder({
        invoice: input.invoice,
        order: orderLines,
        ...(receipts ? { receipts } : {}),
      });
      const { supplierConfidence, ...evidence } = order;
      const incomplete =
        (input.threeWayRequired && !input.receiptQuantitiesAvailable) || comparison.incomplete;
      return {
        order: evidence,
        mode: input.threeWayRequired ? ("three_way" as const) : ("two_way" as const),
        status: incomplete
          ? ("incomplete" as const)
          : comparison.matched
            ? ("pass" as const)
            : ("fail" as const),
        supplierConfidence,
        matchedLines: comparison.lines.filter((line) => line.matched).length,
        invoiceLines: input.invoice.length,
        exceptions: [
          ...(input.threeWayRequired && !input.receiptQuantitiesAvailable
            ? ["Goods receipt quantities are unavailable; three-way match cannot be verified."]
            : []),
          ...(comparison.incomplete
            ? [
                "The purchase order exceeded the fuzzy matching work limit; exact-description matches were checked, but a manual line review is required.",
              ]
            : comparison.exceptions.map(
                (exception) => `${exception.code.replaceAll("_", " ")}: ${exception.key}`,
              )),
        ],
      };
    })
    .sort(
      (left, right) =>
        right.supplierConfidence - left.supplierConfidence ||
        right.matchedLines - left.matchedLines ||
        right.order.orderDate.localeCompare(left.order.orderDate),
    )
    .slice(0, 5);
}

export function reconcileSupplierStatement<
  TStatement extends {
    reference?: string;
    supplierId?: string;
    totalMinor?: number;
    currency?: string;
    date?: string;
    entryKind?: "bill" | "credit_note" | "payment" | "unknown";
  },
  TPayable extends {
    reference?: string;
    supplierId?: string;
    totalMinor?: number;
    currency?: string;
    date?: string;
    entryKind?: "bill" | "credit_note" | "payment";
  },
>(input: { statement: TStatement[]; payables: TPayable[]; supplierId: string }) {
  const candidates = input.payables.filter((p) => p.supplierId === input.supplierId);
  const used = new Set<number>();
  const lines = input.statement.map((line) => {
    const ranked = candidates
      .map((payable, index) => {
        if (line.entryKind && line.entryKind !== "unknown" && line.entryKind !== payable.entryKind)
          return { payable, index, score: 0, referenceMatches: false, amountMatches: false };
        const referenceMatches = Boolean(
          line.reference && payable.reference && norm(line.reference) === norm(payable.reference),
        );
        const amountMatches = Boolean(
          line.totalMinor !== undefined &&
          payable.totalMinor === line.totalMinor &&
          line.currency === payable.currency,
        );
        const score =
          (referenceMatches ? 0.65 : 0) +
          (amountMatches ? 0.25 : 0) +
          (line.date && payable.date === line.date ? 0.1 : 0);
        return { payable, index, score, referenceMatches, amountMatches };
      })
      .filter((x) => !used.has(x.index))
      .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (best && best.score >= 0.65) {
      used.add(best.index);
      const tied = ranked[1] && best.score - ranked[1].score < 0.05;
      if (tied)
        return {
          status: "ambiguous_match" as const,
          statement: line,
          confidence: best.score,
        };
      return {
        status:
          !best.amountMatches && best.referenceMatches
            ? ("amount_mismatch" as const)
            : best.score >= 0.9
              ? ("matched" as const)
              : ("probable_match" as const),
        statement: line,
        payable: best.payable,
        confidence: best.score,
      };
    }
    return { status: "missing_in_books" as const, statement: line, confidence: 0 };
  });
  const notOnStatement = candidates.filter(
    (candidate) =>
      candidate.reference &&
      !input.statement.some(
        (line) =>
          line.reference &&
          norm(line.reference) === norm(candidate.reference!) &&
          (!line.entryKind ||
            line.entryKind === "unknown" ||
            line.entryKind === candidate.entryKind),
      ),
  );
  return {
    lines,
    notOnStatement,
    matchedCount: lines.filter((x) => x.status === "matched").length,
    missingCount: lines.filter((x) => x.status === "missing_in_books").length,
  };
}

export function detectFraudSignals<
  T extends {
    supplierId?: string;
    totalMinor?: number;
    currency?: string;
    reference?: string;
    bankAccountChanged?: boolean;
  },
>(candidate: T, prior: T[]) {
  const flags: IdpException[] = [];
  if (candidate.bankAccountChanged)
    flags.push({
      code: "supplier_bank_detail_change",
      severity: "block",
      message: "Supplier bank details changed. Verify through an independent trusted channel.",
    });
  if (
    findDuplicates(
      { documentId: "candidate", ...candidate },
      prior.map((x, i) => ({ documentId: String(i), ...x })),
    ).length
  )
    flags.push({
      code: "possible_duplicate",
      severity: "block",
      message: "A likely duplicate document exists in the accounting workspace.",
    });
  const comparable = prior
    .filter(
      (x) =>
        x.supplierId === candidate.supplierId &&
        x.currency === candidate.currency &&
        typeof x.totalMinor === "number",
    )
    .map((x) => x.totalMinor!);
  if (candidate.totalMinor !== undefined && comparable.length >= 5) {
    const sorted = [...comparable].sort((a, b) => a - b),
      median = sorted[Math.floor(sorted.length / 2)]!;
    if (median > 0 && candidate.totalMinor > median * 5)
      flags.push({
        code: "supplier_amount_outlier",
        severity: "review",
        message: "Amount is more than five times the supplier's historical median.",
      });
  }
  if (candidate.reference && /^(?:test|sample|0000+|xxx+|[?*]+)$/i.test(candidate.reference.trim()))
    flags.push({
      code: "suspicious_reference",
      severity: "review",
      message: "Invoice reference has an unusual placeholder pattern.",
    });
  return flags;
}
