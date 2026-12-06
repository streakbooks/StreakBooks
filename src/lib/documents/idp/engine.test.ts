import { describe, expect, it } from "vitest";
import {
  applyLearnedSupplierMemory,
  applyCorrection,
  advisePurchaseOrderMatches,
  suggestSupplierAccounts,
  consensusOcr,
  detectFraudSignals,
  extractAccountingDocument,
  extractStatementLines,
  findDuplicates,
  matchPurchaseOrder,
  matchSupplier,
  predictAccounts,
  reconcileSupplierStatement,
  runOcrEnsemble,
} from "./engine";
import { applyIdpRules } from "./rules";
import { benchmarkIdp } from "./benchmark";
import type { OcrEngine, OcrResult, SupplierProfile } from "./types";

const profile: SupplierProfile = {
  supplierId: "supplier-1",
  displayName: "Harbor Supply Ltd",
  aliases: ["Harbor Supply", "Harbor Supplies"],
  currency: "USD",
  glHistory: [
    { accountId: "expense-1", description: "office paper and ink", acceptedCount: 4 },
    { accountId: "expense-2", description: "shipping freight", acceptedCount: 1 },
  ],
};
const fixture: OcrResult = {
  engine: "fixture-text",
  elapsedMs: 8,
  pages: [
    {
      page: 1,
      lines: [
        { text: "TAX INVOICE" },
        { text: "Supplier: Harbor Supply" },
        { text: "Invoice No: HS-2026-91" },
        { text: "Invoice Date: 2026-11-12" },
        { text: "Due Date: 2026-12-12" },
        { text: "Currency: USD" },
        { text: "Description        Qty        Unit Price        Amount" },
        { text: "Office paper       2          $12.00            $24.00" },
        { text: "Subtotal: $24.00" },
        { text: "GST 10%: $2.40" },
        { text: "Tax total: $2.40" },
        { text: "Total due: $26.40" },
      ],
    },
  ],
};

describe("StreakBooks provider-neutral IDP accounting engine", () => {
  it("extracts invoice fields with provenance, lines, tax and arithmetic exceptions", () => {
    const result = extractAccountingDocument([fixture], [profile]);
    expect(result.kind.value).toBe("bill");
    expect(result.supplier?.value).toBe("Harbor Supply Ltd");
    expect(result.reference?.value).toBe("HS-2026-91");
    expect(result.issueDate?.value).toBe("2026-11-12");
    expect(result.total?.value).toEqual({ minor: 2640, currency: "USD" });
    expect(result.taxRates.map((x) => x.value)).toContain(10);
    expect(result.lineItems.length).toBeGreaterThan(0);
    expect(result.lineItems[0]?.unitPrice?.value).toEqual({ minor: 1200, currency: "USD" });
    expect(result.total?.evidence[0]?.page).toBe(1);
    expect(result.exceptions.map((x) => x.code)).not.toContain("totals_do_not_balance");
  });

  it("recognizes Portuguese supplier and invoice-reference labels", () => {
    const result = extractAccountingDocument(
      [
        {
          engine: "portuguese-label-fixture",
          pages: [
            {
              page: 1,
              lines: [
                { text: "Fatura" },
                { text: "Estabelecimento: Mercearia Estrela Lda" },
                { text: "Número da fatura: FAT-7781" },
                { text: "Data da fatura: 17/04/2026" },
              ],
            },
          ],
        },
      ],
      [],
      { languageHints: ["por"] },
    );

    expect(result.supplier?.value).toBe("Mercearia Estrela Lda");
    expect(result.supplier?.method).toBe("supplier-label");
    expect(result.reference?.value).toBe("FAT-7781");
    expect(result.reference?.method).toBe("reference-label");
    expect(result.issueDate?.value).toBe("2026-04-17");
  });

  it("finds a legal supplier entity below the invoice header without selecting the buyer", () => {
    const result = extractAccountingDocument([
      {
        engine: "lower-page-entity-fixture",
        pages: [
          {
            page: 1,
            lines: [
              { text: "TAX INVOICE" },
              { text: "Bill to" },
              { text: "Customer GmbH" },
              ...Array.from({ length: 12 }, (_, index) => ({
                text: `Invoice details ${index + 1}`,
              })),
              { text: "Acme Retail Ltd" },
            ],
          },
        ],
      },
    ]);

    expect(result.supplier?.value).toBe("Acme Retail Ltd");
    expect(result.supplier?.method).toBe("document-entity-header");
  });

  it("does not parse a Portuguese VAT rate as money and extracts the IVA amount", () => {
    const result = extractAccountingDocument(
      [
        {
          engine: "portuguese-iva-fixture",
          pages: [
            {
              page: 1,
              lines: [
                { text: "Fatura" },
                { text: "IVA 23%: EUR 4,50" },
                { text: "Total a pagar: EUR 23,98" },
              ],
            },
          ],
        },
      ],
      [],
      { languageHints: ["por"] },
    );

    expect(result.taxTotal?.value).toEqual({ minor: 450, currency: "EUR" });
    expect(result.total?.value).toEqual({ minor: 2398, currency: "EUR" });
    expect(result.taxRates.map((rate) => rate.value)).toContain(23);
  });

  it("recognizes global ISO currency precision and abstains on ambiguous symbols", () => {
    const extractTotal = (text: string) =>
      extractAccountingDocument([
        { engine: "currency-fixture", pages: [{ page: 1, lines: [{ text }] }] },
      ]);

    expect(extractTotal("Currency: CLF\nTotal due: CLF 1.2345").total?.value).toEqual({
      minor: 12345,
      currency: "CLF",
    });
    expect(extractTotal("Currency: ISK\nTotal due: ISK 1234").total?.value).toEqual({
      minor: 1234,
      currency: "ISK",
    });
    const ambiguous = extractTotal("Total due: $1,234.56");
    expect(ambiguous.total).toBeUndefined();
    expect(ambiguous.exceptions.map((exception) => exception.code)).toContain(
      "amount_currency_unresolved",
    );
    expect(extractTotal("Currency: ABC\nTotal due: ABC 12.34").total).toBeUndefined();
  });

  it("abstains on ambiguous numeric date order and accepts unambiguous DMY and MDY dates", () => {
    const extractDate = (text: string) =>
      extractAccountingDocument([
        { engine: "date-fixture", pages: [{ page: 1, lines: [{ text }] }] },
      ]);

    const ambiguous = extractDate("Invoice Date: 04/05/2026");
    expect(ambiguous.issueDate).toBeUndefined();
    expect(ambiguous.exceptions.map((exception) => exception.code)).toContain(
      "date_order_ambiguous",
    );
    expect(extractDate("Invoice Date: 13/04/2026").issueDate?.value).toBe("2026-04-13");
    expect(extractDate("Invoice Date: 04/13/2026").issueDate?.value).toBe("2026-04-13");
    expect(extractDate("Invoice Date: 03/03/2026").issueDate?.value).toBe("2026-03-03");
    expect(extractDate("Invoice Date: 2026-13-04").issueDate).toBeUndefined();
    const dueOnly = extractAccountingDocument([
      {
        engine: "date-fixture",
        pages: [{ page: 1, lines: [{ text: "Due Date: 13/04/2026" }] }],
      },
    ]);
    expect(dueOnly.issueDate).toBeUndefined();
    expect(dueOnly.dueDate?.value).toBe("2026-04-13");
  });

  it("uses selected Portuguese locale to capture invoice headers, references, dates and tax", () => {
    const result = extractAccountingDocument(
      [
        {
          engine: "portuguese-fixture",
          pages: [
            {
              page: 1,
              lines: [
                { text: "Fatura" },
                { text: "Lojas Benfica Lda" },
                { text: "Fatura n.º FT-2026-0081" },
                { text: "Data da emissão: 04/05/2026" },
                { text: "Total de IVA: 23,00 €" },
                { text: "Total a pagar: 123,00 €" },
              ],
            },
          ],
        },
      ],
      [],
      { languageHints: ["por"] },
    );

    expect(result.kind.value).toBe("bill");
    expect(result.supplier?.value).toBe("Lojas Benfica Lda");
    expect(result.reference?.value).toBe("FT-2026-0081");
    expect(result.issueDate?.value).toBe("2026-05-04");
    expect(result.total?.value).toEqual({ minor: 12300, currency: "EUR" });
    expect(result.taxTotal?.value).toEqual({ minor: 2300, currency: "EUR" });
    expect(result.exceptions.map((exception) => exception.code)).not.toContain(
      "date_order_ambiguous",
    );
  });

  it("accepts a Portuguese invoice label without a number marker and rejects non-ID candidates", () => {
    const extractReference = (lines: string[]) =>
      extractAccountingDocument(
        [
          {
            engine: "portuguese-reference-fixture",
            pages: [{ page: 1, lines: lines.map((text) => ({ text })) }],
          },
        ],
        [],
        { languageHints: ["por"] },
      );

    expect(extractReference(["Fatura: FT-2026-0081"]).reference?.value).toBe("FT-2026-0081");
    expect(extractReference(["Fatura", "Lojas Benfica Lda"]).reference).toBeUndefined();
  });

  it("extracts the billed customer separately for sales-invoice duplicate matching", () => {
    const result = extractAccountingDocument([
      {
        engine: "sales-fixture",
        pages: [
          {
            page: 1,
            lines: [
              { text: "SALES INVOICE" },
              { text: "Bill To: Northstar Studio Ltd" },
              { text: "Invoice No: SI-42" },
              { text: "Invoice Date: 2026-04-12" },
              { text: "Total due: USD 26.40" },
            ],
          },
        ],
      },
    ]);
    expect(result.kind.value).toBe("sales_invoice");
    expect(result.customer?.value).toBe("Northstar Studio Ltd");
    expect(result.customer?.evidence[0]?.text).toContain("Bill To");

    const missingCustomer = extractAccountingDocument([
      {
        engine: "sales-fixture",
        pages: [{ page: 1, lines: [{ text: "SALES INVOICE" }, { text: "Invoice No: SI-43" }] }],
      },
    ]);
    expect(missingCustomer.exceptions).toContainEqual(
      expect.objectContaining({ code: "sales_invoice_customer_missing", severity: "review" }),
    );
  });

  it("runs engines concurrently, isolates a failed engine, and rejects empty/all-failed configurations", async () => {
    const good: OcrEngine = { id: "local-tesseract", version: "1", recognize: async () => fixture };
    const bad: OcrEngine = {
      id: "local-paddle",
      version: "1",
      recognize: async () => {
        throw new Error("offline");
      },
    };
    expect(
      await runOcrEnsemble([good, bad], {
        bytes: new Uint8Array([1]),
        mimeType: "application/pdf",
      }),
    ).toEqual([fixture]);
    await expect(
      runOcrEnsemble([], { bytes: new Uint8Array(), mimeType: "application/pdf" }),
    ).rejects.toThrow("at least one");
    await expect(
      runOcrEnsemble([bad], { bytes: new Uint8Array([1]), mimeType: "application/pdf" }),
    ).rejects.toThrow("All configured");
  });

  it("reports independent OCR agreement separately without inflating OCR confidence", () => {
    const second: OcrResult = { ...fixture, engine: "other-ocr" };
    const result = consensusOcr([fixture, second]);
    expect(result.pages[0]?.lines.map((x) => x.text)).toContain("TAX INVOICE");
    expect(result.pages[0]?.lines[0]?.words?.[0]?.confidence).toBe(0.58);
    expect(result.pages[0]?.lines[0]?.engineIds).toEqual(["fixture-text", "other-ocr"]);
    expect(result.pages[0]?.lines[0]?.engineAgreement).toEqual({
      agreeingEngineCount: 2,
      engineCount: 2,
    });
    const extracted = extractAccountingDocument([result]);
    expect(extracted.kind.evidence[0]?.engineIds).toEqual(["fixture-text", "other-ocr"]);
    expect(extracted.kind.evidence[0]?.engineAgreement).toEqual({
      agreeingEngineCount: 2,
      engineCount: 2,
    });
    const duplicateLinesFromOneEngine: OcrResult = {
      ...fixture,
      pages: fixture.pages.map((page) => ({ ...page, lines: [...page.lines, ...page.lines] })),
    };
    const deduplicated = consensusOcr([duplicateLinesFromOneEngine, second]);
    expect(deduplicated.pages[0]?.lines[0]?.engineAgreement).toEqual({
      agreeingEngineCount: 2,
      engineCount: 2,
    });
  });

  it("matches suppliers by tenant-provided aliases and predicts GL with reasons", () => {
    expect(matchSupplier("Harbor Supplies", [profile])[0]?.profile.supplierId).toBe("supplier-1");
    const prediction = predictAccounts(profile, "office paper", [
      { id: "expense-1", label: "Office supplies" },
      { id: "expense-2", label: "Freight" },
    ]);
    expect(prediction[0]?.accountId).toBe("expense-1");
    expect(prediction[0]?.reasons.length).toBeGreaterThan(0);
  });

  it("abstains from supplier-specific defaults when tenant suppliers are equally plausible", () => {
    const secondSupplier: SupplierProfile = {
      supplierId: "supplier-2",
      displayName: "Harbor Supply Trading",
      aliases: ["Harbor Supply"],
      currency: "EUR",
    };
    const noCurrencyEvidence: OcrResult = {
      ...fixture,
      pages: fixture.pages.map((page) => ({
        ...page,
        lines: page.lines.filter((line) => !line.text.includes("Currency:")),
      })),
    };

    const result = extractAccountingDocument([noCurrencyEvidence], [profile, secondSupplier]);

    expect(result.supplier?.value).toBe("Harbor Supply");
    expect(result.supplier?.method).toBe("supplier-label");
    expect(result.currency).toBeUndefined();
    expect(result.exceptions.map((exception) => exception.code)).toContain(
      "supplier_match_ambiguous",
    );
  });

  it("does not infer a supplier from a name that only appears in document body text", () => {
    const bodyOnlyMention: OcrResult = {
      ...fixture,
      pages: fixture.pages.map((page) => ({
        ...page,
        lines: (() => {
          const lines = page.lines.filter(
            (line) => !line.text.startsWith("Supplier:") && !line.text.startsWith("Currency:"),
          );
          return [
            ...lines.slice(0, 8),
            { text: "Please remit payment to Harbor Supply" },
            ...lines.slice(8),
          ];
        })(),
      })),
    };

    const result = extractAccountingDocument([bodyOnlyMention], [profile]);

    expect(result.supplier).toBeUndefined();
    expect(result.currency).toBeUndefined();
  });

  it("recognizes an unlabelled supplier name in the document header", () => {
    const headerName: OcrResult = {
      ...fixture,
      pages: fixture.pages.map((page) => ({
        ...page,
        lines: (() => {
          const lines = page.lines.filter(
            (line) => !line.text.startsWith("Supplier:") && !line.text.startsWith("Currency:"),
          );
          return [...lines.slice(0, 1), { text: "Harbor Supply Ltd" }, ...lines.slice(1)];
        })(),
      })),
    };

    const result = extractAccountingDocument([headerName], [profile]);

    expect(result.supplier?.value).toBe("Harbor Supply Ltd");
    expect(result.supplier?.method).toBe("tenant-supplier-alias");
    expect(result.supplier?.evidence[0]?.text).toBe("Harbor Supply Ltd");
    expect(result.currency?.value).toBe("USD");
    expect(result.currency?.method).toBe("supplier-history");
  });

  it("learns corrected values only inside the company and detects cross-module duplicates", () => {
    const state = applyCorrection<{
      companyId: string;
      supplierId: string;
      field: string;
      value: string;
      acceptedCount: number;
    }>([], {
      companyId: "a",
      supplierId: "s",
      field: "gl",
      value: "office",
    });
    expect(
      applyCorrection(state, { companyId: "a", supplierId: "s", field: "gl", value: "office" })[0]
        ?.acceptedCount,
    ).toBe(2);
    expect(
      applyCorrection(state, { companyId: "b", supplierId: "s", field: "gl", value: "office" }),
    ).toHaveLength(2);
    expect(
      findDuplicates(
        {
          documentId: "new",
          supplierId: "s",
          reference: "INV-1",
          totalMinor: 5000,
          currency: "USD",
          date: "2026-01-01",
        },
        [
          {
            documentId: "sales",
            supplierId: "s",
            reference: "INV-1",
            totalMinor: 5000,
            currency: "USD",
            date: "2026-01-01",
          },
        ],
      )[0]?.reasons,
    ).toContain("supplier_reference");
  });

  it("uses repeated tenant-reviewed supplier names only for a clear match", () => {
    const base = extractAccountingDocument([fixture], [profile]);
    const originalSupplier = base.supplier!;
    const noisy = {
      ...base,
      supplier: { ...originalSupplier, value: "Harbor Supply Lttd" },
      fields: {
        ...base.fields,
        supplier: { ...originalSupplier, value: "Harbor Supply Lttd" },
      },
    };
    const learned = applyLearnedSupplierMemory(noisy, ["Harbor Supply Ltd", "Harbor Supply Ltd"]);
    expect(learned.supplier?.value).toBe("Harbor Supply Ltd");
    expect(learned.supplier?.method).toBe("tenant-reviewed-supplier-memory");
    expect(learned.supplier?.evidence[0]?.text).toContain("Harbor Supply");
    expect(learned.exceptions.some((item) => item.code === "supplier_memory_applied")).toBe(true);
    expect(applyLearnedSupplierMemory(noisy, ["Harbor Supply Ltd"]).supplier?.value).toBe(
      "Harbor Supply Lttd",
    );
    expect(
      applyLearnedSupplierMemory(noisy, [
        "Harbor Supply Ltd",
        "Harbor Supply Ltd",
        "Harbor Supply Ltx",
        "Harbor Supply Ltx",
      ]).supplier?.value,
    ).toBe("Harbor Supply Lttd");
  });

  it("detects fraud signals, performs two and three-way matching, and reconciles statements", () => {
    expect(
      detectFraudSignals(
        {
          supplierId: "s",
          reference: "INV-1",
          totalMinor: 500,
          currency: "USD",
          bankAccountChanged: true,
        },
        [
          {
            documentId: "old",
            supplierId: "s",
            reference: "INV-1",
            totalMinor: 500,
            currency: "USD",
          },
        ],
      ).map((x) => x.code),
    ).toEqual(expect.arrayContaining(["supplier_bank_detail_change", "possible_duplicate"]));
    const line = { key: "paper", quantity: 2, unitPriceMinor: 1200, currency: "USD" };
    expect(matchPurchaseOrder({ invoice: [line], order: [line] }).matched).toBe(true);
    expect(
      matchPurchaseOrder({ invoice: [line], order: [line], receipts: [{ ...line, quantity: 1 }] })
        .matched,
    ).toBe(false);
    const reconciliation = reconcileSupplierStatement({
      supplierId: "s",
      statement: [{ reference: "B-1", totalMinor: 100, currency: "USD" }],
      payables: [
        { supplierId: "s", reference: "B-1", totalMinor: 100, currency: "USD" },
        { supplierId: "s", reference: "B-2", totalMinor: 200, currency: "USD" },
      ],
    });
    expect(reconciliation.lines[0]?.status).toBe("matched");
    expect(reconciliation.notOnStatement).toHaveLength(1);

    const amountMismatch = reconcileSupplierStatement({
      supplierId: "s",
      statement: [
        { reference: "B-1", totalMinor: 101, currency: "USD", entryKind: "bill" as const },
      ],
      payables: [
        {
          supplierId: "s",
          reference: "B-1",
          totalMinor: 100,
          currency: "USD",
          entryKind: "bill" as const,
        },
      ],
    });
    expect(amountMismatch.lines[0]).toMatchObject({
      status: "amount_mismatch",
      payable: { totalMinor: 100 },
    });

    const ambiguous = reconcileSupplierStatement({
      supplierId: "s",
      statement: [
        { reference: "B-1", totalMinor: 100, currency: "USD", entryKind: "bill" as const },
      ],
      payables: [
        {
          supplierId: "s",
          reference: "B-1",
          totalMinor: 100,
          currency: "USD",
          entryKind: "bill" as const,
          id: "one",
        },
        {
          supplierId: "s",
          reference: "B-1",
          totalMinor: 100,
          currency: "USD",
          entryKind: "bill" as const,
          id: "two",
        },
      ],
    });
    expect(ambiguous.lines[0]?.status).toBe("ambiguous_match");
    expect(ambiguous.lines[0]?.payable).toBeUndefined();

    const otherDocumentKind = reconcileSupplierStatement({
      supplierId: "s",
      statement: [
        { reference: "SAME-1", totalMinor: 100, currency: "USD", entryKind: "bill" as const },
      ],
      payables: [
        {
          supplierId: "s",
          reference: "SAME-1",
          totalMinor: 100,
          currency: "USD",
          entryKind: "bill" as const,
        },
        {
          supplierId: "s",
          reference: "SAME-1",
          totalMinor: 25,
          currency: "USD",
          entryKind: "credit_note" as const,
          id: "other-kind",
        },
      ],
    });
    expect(otherDocumentKind.notOnStatement.map((record) => record.id)).toContain("other-kind");
  });

  it("supports advisory PO matching and fails closed on missing receipt evidence", () => {
    const invoice = [{ key: "Office paper", quantity: 2, unitPriceMinor: 1200, currency: "USD" }];
    const orders = [
      {
        id: "po-1",
        orderNumber: "PO-1",
        supplierName: "Harbor Supply Ltd",
        currency: "USD",
        totalMinor: 2400,
        orderDate: "2026-11-20",
        status: "sent",
        supplierConfidence: 1,
        lines: [
          {
            description: "Office paper",
            quantity: 3,
            quantityReceived: 3,
            quantityBilled: 1,
            unitPriceMinor: 1200,
          },
        ],
      },
    ];
    const twoWay = advisePurchaseOrderMatches({
      supplierName: "Harbor Supply Ltd",
      currency: "USD",
      invoice,
      threeWayRequired: false,
      receiptQuantitiesAvailable: true,
      orders,
    });
    expect(twoWay[0]).toMatchObject({ mode: "two_way", status: "pass", matchedLines: 1 });

    const partialInvoice = [{ ...invoice[0]!, quantity: 1 }];
    expect(
      advisePurchaseOrderMatches({
        supplierName: "Harbor Supply Ltd",
        currency: "USD",
        invoice: partialInvoice,
        threeWayRequired: false,
        receiptQuantitiesAvailable: true,
        orders,
      })[0],
    ).toMatchObject({ status: "pass", matchedLines: 1 });

    const missingReceipts = advisePurchaseOrderMatches({
      supplierName: "Harbor Supply Ltd",
      currency: "USD",
      invoice,
      threeWayRequired: true,
      receiptQuantitiesAvailable: false,
      orders,
    });
    expect(missingReceipts[0]).toMatchObject({ mode: "three_way", status: "incomplete" });

    expect(
      advisePurchaseOrderMatches({
        supplierName: "Harbor Supply Ltd",
        currency: "EUR",
        invoice,
        threeWayRequired: false,
        receiptQuantitiesAvailable: true,
        orders,
      }),
    ).toEqual([]);
  });

  it("does not reuse one purchase-order line for duplicate invoice descriptions", () => {
    const result = matchPurchaseOrder({
      invoice: [
        { key: "Office paper", quantity: 1, unitPriceMinor: 1200, currency: "USD" },
        { key: "Office paper", quantity: 1, unitPriceMinor: 1200, currency: "USD" },
      ],
      order: [{ key: "Office paper", quantity: 1, unitPriceMinor: 1200, currency: "USD" }],
    });
    expect(result.lines.map((line) => line.orderFound)).toEqual([true, false]);
    expect(result.matched).toBe(false);
  });

  it("matches reordered and lightly varied PO descriptions one-to-one", () => {
    const result = matchPurchaseOrder({
      invoice: [
        { key: "Office paper A4 80 gsm", quantity: 2, unitPriceMinor: 1200, currency: "USD" },
        { key: "Copy paper A4 white", quantity: 1, unitPriceMinor: 800, currency: "USD" },
      ],
      order: [
        { key: "A4 80gsm office paper", quantity: 3, unitPriceMinor: 1200, currency: "USD" },
        { key: "White copy paper A4", quantity: 2, unitPriceMinor: 800, currency: "USD" },
      ],
    });
    expect(result.matched).toBe(true);
    expect(result.lines[0]!.descriptionSimilarity).toBeGreaterThan(0.55);
    expect(result.lines[1]!.descriptionSimilarity).toBe(1);
    expect(new Set(result.lines.map((line) => line.orderFound)).size).toBe(1);
  });

  it("uses globally stronger line pairs and abstains on unrelated descriptions", () => {
    const result = matchPurchaseOrder({
      invoice: [
        { key: "Office supplies", quantity: 1, unitPriceMinor: 500, currency: "USD" },
        {
          key: "Office supplies and printer paper",
          quantity: 1,
          unitPriceMinor: 1200,
          currency: "USD",
        },
        { key: "Contract law consultation", quantity: 1, unitPriceMinor: 1200, currency: "USD" },
      ],
      order: [
        {
          key: "Printer paper office supplies",
          quantity: 2,
          unitPriceMinor: 1200,
          currency: "USD",
        },
        { key: "Office supplies", quantity: 2, unitPriceMinor: 500, currency: "USD" },
      ],
    });
    expect(result.lines[0]).toMatchObject({ orderFound: true, amountOk: true });
    expect(result.lines[1]).toMatchObject({ orderFound: true, amountOk: true });
    expect(result.lines[2]).toMatchObject({ orderFound: false, descriptionSimilarity: 0 });
    expect(result.matched).toBe(false);
  });

  it("uses exact matches and reports incomplete when fuzzy work exceeds its bound", () => {
    const invoice = Array.from({ length: 50 }, (_, index) => ({
      key: index === 0 ? "Exact line" : `Invoice line ${index}`,
      quantity: 1,
      unitPriceMinor: 100,
      currency: "USD",
    }));
    const order = Array.from({ length: 2_001 }, (_, index) => ({
      key: index === 2_000 ? "Exact line" : `Unrelated order line ${index}`,
      quantity: 1,
      unitPriceMinor: 100,
      currency: "USD",
    }));
    const result = matchPurchaseOrder({ invoice, order });
    expect(result.incomplete).toBe(true);
    expect(result.matched).toBe(false);
    expect(result.lines[0]).toMatchObject({ orderFound: true, matched: true });
    expect(result.exceptions).toContainEqual({
      code: "po_fuzzy_limit_reached",
      key: "Purchase-order line scan",
    });
  });

  it("ranks GL accounts from one unambiguous supplier and only that supplier's history", () => {
    const suppliers = [
      { supplierId: "supplier-1", displayName: "Harbor Supply Ltd" },
      { supplierId: "supplier-2", displayName: "Other Supplier Ltd" },
    ];
    const accounts = [
      { id: "expense-1", label: "6100 · Office expenses" },
      { id: "expense-2", label: "6200 · Travel" },
    ];
    const result = suggestSupplierAccounts({
      supplierName: "Harbor Supply Ltd",
      suppliers,
      descriptions: ["Monthly office paper"],
      glHistory: [
        {
          supplierId: "supplier-1",
          accountId: "expense-1",
          description: "Monthly office paper",
        },
        {
          supplierId: "supplier-2",
          accountId: "expense-2",
          description: "Monthly office paper",
        },
      ],
      accounts,
    });
    expect(result.supplier?.supplierId).toBe("supplier-1");
    expect(result.lines[0]?.candidates[0]?.accountId).toBe("expense-1");
    expect(result.lines[0]?.candidates.map((candidate) => candidate.accountId)).not.toContain(
      "expense-2",
    );
  });

  it("abstains from supplier coding when supplier identity is ambiguous", () => {
    const result = suggestSupplierAccounts({
      supplierName: "Acme Supplier",
      suppliers: [
        { supplierId: "supplier-1", displayName: "Acme Supplier Ltd" },
        { supplierId: "supplier-2", displayName: "Acme Supplier Group" },
      ],
      descriptions: ["Monthly services"],
      glHistory: [
        { supplierId: "supplier-1", accountId: "expense-1", description: "Monthly services" },
      ],
      accounts: [{ id: "expense-1", label: "6100 · Office expenses" }],
    });
    expect(result.supplier).toBeNull();
    expect(result.lines[0]?.candidates).toEqual([]);
  });

  it("applies bounded custom rules without executing caller-supplied code", () => {
    const extraction = extractAccountingDocument([fixture], [profile]);
    const result = applyIdpRules(extraction, [
      {
        id: "harbor-expense",
        name: "Harbor coding suggestion",
        enabled: true,
        when: { field: "supplier", operator: "contains", value: "Harbor" },
        then: { action: "suggest_gl", value: "expense-1" },
      },
    ]);
    expect(result.glAccountId).toBe("expense-1");
    expect(result.appliedRuleIds).toEqual(["harbor-expense"]);
  });

  it("reports field accuracy, line recall, failures and latency over a supplied gold corpus", () => {
    const report = benchmarkIdp(
      [
        {
          id: "fixture-1",
          ocr: [fixture],
          expected: {
            kind: "bill",
            supplier: "Harbor Supply Ltd",
            reference: "HS-2026-91",
            issueDate: "2026-11-12",
            currency: "USD",
            totalMinor: 2640,
            lineItems: ["Office paper"],
          },
        },
      ],
      [profile],
      (() => {
        let t = 0;
        return () => (t += 2);
      })(),
    );
    expect(report).toMatchObject({
      caseCount: 1,
      completed: 1,
      failed: 0,
      fieldCount: 6,
      fieldCorrect: 6,
      fieldAccuracy: 1,
      lineItemRecall: 1,
      lineItemPrecision: 1,
      latencyMs: { p50: 2, p95: 2, max: 2 },
    });
    expect(report.calibration.sampleCount).toBe(6);
    expect(report.calibration.brierScore).toBeGreaterThanOrEqual(0);
    expect(report.calibration.brierScore).toBeLessThanOrEqual(1);
    expect(report.calibration.expectedCalibrationError).toBeGreaterThanOrEqual(0);
  });

  it("keeps failed extractions in field and line denominators and scores line counts separately", () => {
    const report = benchmarkIdp([
      {
        id: "good",
        ocr: [fixture],
        expected: { supplier: "Harbor Supply", lineItems: ["Office paper"] },
      },
      {
        id: "failed",
        ocr: null as unknown as OcrResult[],
        expected: { reference: "INV-2", lineItems: ["Consulting"] },
      },
    ]);

    expect(report).toMatchObject({
      caseCount: 2,
      completed: 1,
      failed: 1,
      fieldCount: 2,
      fieldCorrect: 1,
      lineItemExpected: 2,
      lineItemExtracted: 1,
      lineItemExtractedTotal: 1,
      lineItemCorrect: 1,
      lineItemPrecision: 1,
      lineItemRecall: 0.5,
      lineItemCountCases: 0,
      lineItemCountAccuracy: null,
      calibration: { sampleCount: 2 },
    });
    expect(report.cases[1]?.fields).toEqual({ reference: false });
    expect(report.cases[1]?.confidences).toEqual({ reference: 0 });
  });

  it("scores a line-count-only gold label without claiming line identity precision", () => {
    const report = benchmarkIdp([
      { id: "count-only", ocr: [fixture], expected: { lineItemCount: 1 } },
    ]);
    expect(report).toMatchObject({
      lineItemExpected: 0,
      lineItemExtracted: 0,
      lineItemExtractedTotal: 1,
      lineItemCountCases: 1,
      lineItemCountCorrect: 1,
      lineItemCountAccuracy: 1,
      lineItemPrecision: null,
      lineItemRecall: null,
    });
  });

  it("extracts statement row dates, descriptions, signed amounts, balances and evidence", () => {
    const rows = extractStatementLines(
      [
        {
          engine: "statement-fixture",
          pages: [
            {
              page: 2,
              lines: [
                { text: "2026-11-01   Office supplies   -$20.00   $180.00" },
                { text: "Opening balance   $200.00" },
              ],
            },
          ],
        },
      ],
      "USD",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      date: { value: "2026-11-01" },
      description: { value: "Office supplies" },
      debit: { value: { minor: 2000, currency: "USD" } },
      balance: { value: { minor: 18000, currency: "USD" } },
    });
    expect(rows[0]?.date.evidence[0]?.page).toBe(2);
  });
});
