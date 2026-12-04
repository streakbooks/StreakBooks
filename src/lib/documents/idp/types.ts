/** Provider-neutral contracts for StreakBooks IDP. No provider payloads cross this boundary. */
export type DocumentKind =
  | "bill"
  | "receipt"
  | "credit_note"
  | "purchase_order"
  | "supplier_statement"
  | "bank_statement"
  | "sales_invoice"
  | "unknown";

export type Point = { x: number; y: number };
export type Region = { page: number; polygon: Point[] };
export type OcrWord = {
  text: string;
  confidence: number;
  region?: Region;
};
export type EngineAgreement = { agreeingEngineCount: number; engineCount: number };
export type OcrLine = {
  text: string;
  words?: OcrWord[];
  region?: Region;
  engineIds?: string[];
  engineAgreement?: EngineAgreement;
};
export type OcrPage = { page: number; width?: number; height?: number; lines: OcrLine[] };
export type OcrResult = {
  engine: string;
  pages: OcrPage[];
  elapsedMs?: number;
  warnings?: string[];
};
export interface OcrEngine {
  readonly id: string;
  readonly version: string;
  recognize(input: {
    bytes: Uint8Array;
    mimeType: string;
    languageHints?: string[];
  }): Promise<OcrResult>;
}

export type Evidence = {
  page: number;
  text: string;
  region?: Region;
  engineIds: string[];
  engineAgreement?: EngineAgreement;
};
export type Extracted<T> = { value: T; confidence: number; evidence: Evidence[]; method: string };
export type Money = { minor: number; currency: string };
export type ExtractedLineItem = {
  description: Extracted<string>;
  quantity?: Extracted<number>;
  unitPrice?: Extracted<Money>;
  net?: Extracted<Money>;
  taxRate?: Extracted<number>;
  tax?: Extracted<Money>;
  gross?: Extracted<Money>;
};
export type ExtractedStatementLine = {
  date: Extracted<string>;
  description: Extracted<string>;
  reference?: Extracted<string>;
  debit?: Extracted<Money>;
  credit?: Extracted<Money>;
  balance?: Extracted<Money>;
};
export type InvoiceExtraction = {
  kind: Extracted<DocumentKind>;
  supplier?: Extracted<string>;
  customer?: Extracted<string>;
  reference?: Extracted<string>;
  issueDate?: Extracted<string>;
  dueDate?: Extracted<string>;
  currency?: Extracted<string>;
  subtotal?: Extracted<Money>;
  taxTotal?: Extracted<Money>;
  total?: Extracted<Money>;
  taxRates: Extracted<number>[];
  lineItems: ExtractedLineItem[];
  fields: Record<string, Extracted<string | number | Money>>;
  exceptions: IdpException[];
  engines: Array<{ id: string; elapsedMs?: number }>;
};
export type IdpException = {
  code: string;
  severity: "info" | "review" | "block";
  message: string;
  fields?: string[];
};
export type SupplierProfile = {
  supplierId: string;
  displayName: string;
  aliases: string[];
  referencePatterns?: string[];
  currency?: string;
  glHistory?: Array<{ accountId: string; description: string; acceptedCount: number }>;
};
export type AccountCandidate = {
  accountId: string;
  label: string;
  acceptedCount: number;
  reasons: string[];
  confidence: number;
};
export type LearningEvent = {
  companyId: string;
  supplierId: string;
  correctedField: string;
  correctedValue: string;
  sourceDocumentId: string;
  occurredAt: string;
  actorId: string;
};
