# StreakBooks IDP Engine — architecture and benchmark plan

Status: provider-neutral accounting intelligence core is merged into `main` (PR #185), browser-
local English OCR/PDF capture in PR #186, source-page visual map in PR #187, tenant-scoped,
append-only correction evidence plus conservative supplier memory in PR #188, read-only PO
suggestions in PR #189, supplier GL suggestions in PR #190, purchase tax suggestions in PR #191,
and tenant-scoped bill/expense duplicate suggestions in PR #192, and expense-claim duplicate review
in PR #193, and supplier statement OCR review in PR #194. PR #195 adds conservative fuzzy
purchase-order line matching with global one-to-one assignment and bounded exact-match fallback.
PR #196 adds a second local OCR engine (PaddleOCR PP-OCRv5), same-origin model and WASM assets with
pinned hashes, and per-line consensus provenance. This follow-up adds billed-customer extraction
and permission-scoped duplicate suggestions for sales invoices. PR #199 extends local currency
minor-unit support from runtime ISO data and abstains on ambiguous currency symbols. This follow-up
extends statement comparison to approved bills, credit notes, and paid supplier payments. Statement
rows and matches are advisory; they do not create, approve, link or post accounting records.
Statement comparison now compares same-supplier approved bills and credit notes plus paid supplier payments. Matching
remains advisory; it does not propose or change allocations. Tax suggestions abstain when
date, rate, or treatment is insufficient (including ambiguous zero-rate categories). GL
suggestions are deterministic history rankings, not a trained model. Invoice date extraction
abstains on numeric day/month versus month/day ambiguity and raises a review exception; unambiguous
numeric and ISO dates remain extractable. Real-world corpus accuracy,
hosted migration/deployment, standalone capture and competitive benchmark superiority remain
unverified.

## Product boundary

`src/lib/documents/idp` owns original provider-neutral contracts and deterministic accounting
logic. OCR vendors and self-hosted OCR workers must adapt into `OcrResult`; StreakBooks extraction,
validation, evidence, supplier matching, coding hints, duplicate detection, matching and rules
operate on that canonical format. This separation supports the accounting app and later API or
self-hosted distributions without making a cloud OCR service mandatory. Existing Azure OCR remains
an optional integration and continues to require explicit user consent.

OCR consensus preserves the selected engine's confidence values and records agreement as a separate
count of distinct engines. Repeated lines from one engine cannot increase that count. Agreement is
provenance, not a calibrated probability or accuracy guarantee.

The engine is a suggestion and exception layer. It does not approve reviews, create bills, post
journals or mutate accounting records. Consumers must retain tenant scoping and use the existing
permission, review, authorisation, posting and RLS boundaries. Supplier history and correction
events must be loaded and persisted within one company; never train across tenants by default.

## Draft capture entry points

`SmartDocumentCapture` is a reusable, browser-local PDF/JPEG/PNG capture and review dialog exposed
from the Bills and Purchase Orders draft workflows. It runs the local OCR/PDF pipeline in the
browser, shows field confidence and extraction warnings, and adds the original file to the normal
draft attachment queue only after the user chooses **Add to draft**. An exact, normalised supplier
name may select one unambiguous supplier; document date and invoice reference may prefill the bill,
and date/supplier suggestions may prefill a purchase order. No extracted amount, tax or line coding
is applied automatically. Those values remain visible in the review dialog and the user confirms
coding, tax, lines and totals through the existing accounting form. Saved drafts still use the
existing attachment endpoints, permissions and storage policies.

Capture passes tenant supplier profiles to extraction separately from accepted correction memory.
Supplier aliases are matched only on an explicit supplier line or among the first eight OCR lines;
body-text mentions cannot select a supplier or apply its default currency. Correction memory remains
based on repeated tenant-scoped review events.

This is an initial shared component integration, not yet a global capture inbox: upload actions on
the Bills and Purchase Orders lists open their draft workflows; other modules, purchase-order-linked
bill creation, bulk capture/splitting, visual evidence mapping in this dialog, and context-aware
two-/three-way matching at capture time remain follow-up work.

## OCR providers and Azure Document Intelligence

| Environment       | Default OCR                                   | Azure                         |
| ----------------- | --------------------------------------------- | ----------------------------- |
| Local development | Local capture (PaddleOCR + Tesseract, PDF.js) | Off unless explicitly enabled |
| Vercel Preview    | Local capture                                 | Off unless explicitly enabled |
| Vercel Production | Local capture                                 | Off unless explicitly enabled |

`src/lib/documents/ocr-config.server.ts` is the single place that decides which methods a deployment
offers. Local capture never depends on Azure settings. Azure is offered only when
`DOCUMENT_OCR_AZURE_ENABLED=true` (or `DOCUMENT_OCR_PROVIDER=azure`, which also makes it the method
shown first); credentials on the server are never enough on their own. Invalid values are reported in
the panel and leave Azure off. Reading configuration and the availability check never call Azure.

When a user explicitly chooses Azure (`src/lib/documents/ocr.functions.ts`):

1. The company document MANAGE permission is checked first.
2. Azure must be enabled and fully configured, otherwise the user gets a configuration error naming the
   missing settings. StreakBooks never falls back to local OCR on its own; the user can retry or choose
   local OCR.
3. The user must tick a consent box for this document. Consent resets for every document.
4. The attachment must be a private company document awaiting review, PDF/PNG/JPEG up to 8 MB.
   Documents classified as statements are refused (bank statements use the Banking import).
5. The file must fit the configured Azure tier (see below), checked before the document is downloaded
   or sent. The document (first 3 pages, or 2 on the Free tier) goes to the chosen model; the browser
   receives only a signed job token bound to company, file, user, result and model, valid for 45
   minutes.
6. Start, completion and failure are audit-logged (`document.ocr.start|completed|failed`).

| Document                  | Azure model (REST 2024-11-30, v4.0 GA)                                    |
| ------------------------- | ------------------------------------------------------------------------- |
| Purchase or sales invoice | `prebuilt-invoice`; the shared engine decides purchase vs sales           |
| Receipt                   | `prebuilt-receipt`; no currency code means the total is left for the user |
| Other scanned document    | `prebuilt-layout`; suggestions come from the shared engine                |
| Bank statement            | Not sent to Azure                                                         |

Azure layout lines become the provider-neutral `OcrResult`, so supplier/customer recognition,
evidence, duplicate checks, purchase-order matching, account and tax suggestions run exactly as for
local capture. Nothing is posted: results fill blank review fields only after the user applies them.

Submission is never retried automatically (a repeated request could be billed twice). While polling,
rate limits (429), Azure outages (5xx) and timeouts count as "still processing" and honour
`Retry-After`; expired results (404) ask for a new extraction; rejected credentials (401/403) are
reported as a configuration problem. Provider responses are capped at 4 MB.

### Azure pricing tier limits

`AZURE_DOCUMENT_INTELLIGENCE_TIER` is optional. Leave it empty (or `S0`) for paid tiers: Azure reads
the first 3 pages of files up to 8 MB (StreakBooks' own limits). Set `F0` for the Free tier: Azure
refuses PDFs over 2 pages (page count read on the server; if it cannot be determined, only pages 1-2
are requested) and files over 4 MB before anything is sent. The panel shows
the active limits. Any other value is reported as a configuration error and leaves Azure off; local
OCR is never affected by this setting.

### Which provider processed a document

Every completed run is recorded in `document_ocr_runs` (provider `local` or `azure` and the engine or
model identifiers only, never extracted text). Local runs are recorded through the checked
`record_local_document_ocr_run` RPC (MANAGE on the company document; it can only record `local`).
Azure runs are recorded only by the server through `record_azure_document_ocr_run` (service role),
after the signed job token, MANAGE permission and Azure's completed result were verified, keyed by
the Azure result id so a repeated check never records or audits the same job twice. Users therefore
cannot fabricate an Azure completion. Anyone who can view the document sees "OCR processed by: …" in
the review screen. Local runs are also audit-logged as `document.ocr.local.completed` with the
provider and engines only. Local OCR runs entirely in the browser;
`src/lib/documents/idp/local-ocr-boundary.test.ts` fails if the local OCR modules ever import the Azure
provider, server-only modules, server functions or Node built-ins.

### Activating Azure later

1. Create an Azure Document Intelligence resource and copy its endpoint and key.
2. Add `AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT` (`https://<name>.cognitiveservices.azure.com`).
3. Add `AZURE_DOCUMENT_INTELLIGENCE_KEY`.
4. Add `DOCUMENT_OCR_JOB_SIGNING_KEY`, a random secret of at least 32 characters
   (for example `openssl rand -base64 48`).
5. Keep `DOCUMENT_OCR_PROVIDER=paddle`.
6. Set `DOCUMENT_OCR_AZURE_ENABLED=true`.
7. On the Azure Free tier, set `AZURE_DOCUMENT_INTELLIGENCE_TIER=F0`.
8. Redeploy on Vercel after changing environment variables (Project → Settings → Environment
   Variables, then redeploy Preview/Production). Never commit these values.

## Capability status

| Capability                             | Local core                                                                                                                                                                                                           | Production status / evidence                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-engine OCR consensus             | Adapter contract, parallel isolation and consensus; local browser runtime bundles Tesseract.js and PaddleOCR PP-OCRv5 with same-origin models and ONNX WASM                                                          | Headless Chromium smoke exercises both engines for images and scanned PDFs, line provenance and zero remote requests. A 10-document Portuguese gold-label pilot ran, but field accuracy and latency remain below release expectations; no independent competitor run                                                                                                                                                  |
| PDF parsing and scanned pages          | Local follow-up reads positioned PDF text, renders sparse/scanned pages, and runs local OCR engines for image and scanned PDF content                                                                                | Synthetic browser smoke covers digital PDFs, scanned PDFs, JPEG/PNG paths; code supports up to 8 MB and 10 PDF pages. Ten local scanned images were benchmarked; this small one-company pilot is not a global or performance-scale evaluation                                                                                                                                                                     |
| Classification and invoice headers     | Deterministic text heuristics with page evidence displayed in the review panel; selected local OCR language guides date interpretation and Portuguese header labels                                                   | Unit fixtures cover Portuguese invoice terms and locale-aware day-first dates; broader multilingual and document-type accuracy remains unverified                                                                                                                                                                                                                                                              |
| Line items and tax                     | Layout-preserving row heuristics, ISO currency minor units from local Intl data with a curated offline fallback, ambiguous-symbol abstention, explicit rates; exact-rate suggestions from company purchase tax codes | Unit fixtures cover global currency precision, ambiguous currency abstention, exact jurisdiction/date matching and abstention for zero-rate and ambiguous treatments; no live tax-code workflow or real-world jurisdiction corpus verification yet                                                                                                                                                                |
| Supplier recognition and GL prediction | Repeated accepted supplier-name corrections can adjust a close local OCR match; cautious document-header candidates can surface for review; same-company posted supplier bills rank likely expense/asset accounts by line description | Aliases require explicit supplier evidence; low-confidence header candidates are explicitly marked for review and never treated as verified supplier identity. Tied candidates abstain and cannot supply profile defaults. Supplier correction and coding history are tenant-scoped. GL suggestions require purchases and accounting view permissions, active supplier identity, posted source bills, and active postable accounts; history scores are not calibrated probabilities |
| Learning from corrections              | Human-saved field changes emit append-only, tenant-scoped review events with actor and before/after values; review history displays them                                                                             | Isolated PostgreSQL trigger, permission, immutability and cross-company RLS tests pass; repeated supplier names are consumed only when confidence and separation thresholds pass                                                                                                                                                                                                                                  |
| Fraud and duplicate signals            | Identical file/reference/amount/date and bank-change/outlier signals; supplier bills, purchase expenses, visible expense claims, and customer sales invoices                                                         | Permission-scoped lookup is capped at 500 rows per record type and surfaces truncation; counterparties must resolve to one exact same-company contact, customer invoices require `sales.view`, and expense-claim visibility follows expense permissions/RLS. Banking and an indexed cross-module duplicate service remain uncovered; not authenticated-staging verified                                           |
| 2-way / 3-way PO matching              | Quantity, unit-price, receipt checks and fuzzy one-to-one line assignment                                                                                                                                            | Document review reads approved same-company purchase orders and shows advisory matches; no writes or posting. Token/character similarity handles reordered descriptions, price only ranks eligible lines, and large comparisons disclose incomplete fuzzy coverage. No authenticated live database workflow test yet                                                                                              |
| Supplier statement reconciliation      | Local statement row extraction and one-to-one candidate matching across approved bills, credit notes and paid supplier payments; amount-mismatch and tied-reference review states                                    | Exact high-confidence supplier resolution and bounded, company-scoped bill/credit/payment queries require `purchases.view`; the visual result is advisory and read-only. Authenticated staging and real-statement corpus coverage remain unverified                                                                                                                                                               |
| Rules and exceptions                   | Restricted declarative operators and three bounded actions; organisation-scoped editor configures up to 20 rules for bill and purchase-order capture                                                                 | Existing version-checked organisation Settings RPC validates and audits the rule JSON; suggestions are review-only. No new table or migration; field-level permission and browser workflow still need dedicated integration verification                                                                                                                                                                          |
| Field confidence and visual mapping    | Confidence, method, page text, engine IDs and polygons; local review panel maps fields to source regions and supports page navigation                                                                                | Synthetic OCR smoke plus coordinate unit test; interactive map not yet verified against a real-document corpus or assistive-technology review                                                                                                                                                                                                                                                                     |
| Standalone API / SaaS / white label    | Adapter boundary can be packaged independently                                                                                                                                                                       | No API deployment, auth tenant model, SLA, licensing or packaging implemented                                                                                                                                                                                                                                                                                                                                     |

The local follow-up loads files through the existing authenticated attachment download, then bounds
the response to 8 MB, disables ambient credentials and remote redirects, and processes bytes in the
browser. PNG/JPEG signatures and dimensions are checked before decode; raster input is capped at
32 million pixels and 20,000 pixels per axis. It bundles PDF.js, the Tesseract.js worker/WASM core
and English `best_int` trained data, optional German, French, Spanish, Portuguese, Italian and Dutch
trained data, plus PaddleOCR PP-OCRv5 detection/recognition models and ONNX
Runtime WASM, all served by the application origin. Model archives are checksum-pinned and clean
builds verify their SHA-256.
Documents are not uploaded to OCR services. See
[`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md).

Local Tesseract and Paddle model workers are reused while captures are serialized within one browser
tab, then released after 90 seconds idle. This avoids repeating model initialization for immediate
batch captures; it does not yet provide server-side queueing or cross-tab scheduling.

`npm run test:idp:browser` exercises embedded English and Portuguese invoice images, a digital-text
PDF and a scanned-image PDF in headless Chromium using the bundled workers/models. Set `IDP_TEST_CHROMIUM_PATH`
to an installed Chrome/Chromium executable when Playwright's pinned browser is unavailable. The
latest observed local times were 5,746 ms for the dual-engine English image path, 3,349 ms for the
dual-engine scanned PDF path, 581 ms for digital PDF text parsing, and 1,764 ms for the synthetic
Portuguese image. Both OCR engines return the expected synthetic text and the browser records zero remote requests. These are synthetic
single-document smoke timings, not throughput benchmarks; they omit attachment storage/network
latency and do not predict real-document accuracy or production concurrency.

Local OCR language selection currently supports English, German, French, Spanish, Portuguese,
Italian and Dutch. Non-English selections run alongside English so common accounting labels remain
recognisable. All language weights are served from the application origin and their upstream source
hashes are pinned. Locale-aware date interpretation and a first set of Portuguese invoice labels are
implemented. The browser smoke verifies model loading and synthetic text only, not real-world accuracy.

## Rights-cleared Portuguese real-document pilot

The optional `npm run benchmark:idp:portuguese` harness scores a deterministic, evenly spaced sample
of up to 100 scanned invoice/receipt documents against the Portuguese-language dataset at
[Zenodo DOI 10.5281/zenodo.6371710](https://zenodo.org/records/6371710), licensed CC BY 4.0. The
record describes 813 images with transcribed supplier, date, total, tax, reference, and identity
fields. Download `1_Images.zip` and `2_Annotations_Json.zip` into the ignored
`work/idp-zenodo-benchmark/` directory. The harness checks both published MD5 checksums, processes
images only in local Chromium, emits aggregate exact-match rates with Wilson 95% intervals and
latency percentiles, and never logs or uploads document values. This one-company, Portuguese corpus
is a language pilot, not a representative global benchmark and not a competitor comparison.

The latest complete 10-document run (before the VAT amount refinement) completed locally with zero
remote requests. Exact match was supplier 0/10, reference 1/10, issue date 6/9, total 3/10 and tax
0/9. Raw OCR text contained the annotated supplier and reference strings in 8/10 documents each, and
the expected total/tax amounts in 10/10 and 9/9. Supplier/reference fields were populated in 10/10
and 7/10; the selected evidence contained the expected supplier in 0/10 and reference in 3/10 cases.
Date, total and tax presence was 7/9, 5/10 and 2/9. Full local capture latency was p50 33,997 ms and
p95 61,929 ms on this Windows run. A subsequent IVA-percentage parser refinement passes its unit
fixture, but a same-size corpus rerun did not complete: Chrome exited before scoring; a single
document Edge smoke passed with 74,265 ms local capture latency. Treat the 10-document numbers as the
last complete corpus result, not evidence for the later refinement. These results expose substantial
accuracy and speed gaps and do not support feature-parity, superiority, or production-readiness
claims.

## Competitor benchmark (capabilities, not an accuracy contest)

Review performed 2026-12-04 from vendor documentation. It describes published features, not hands-on
testing or measured extraction accuracy. StreakBooks does not claim superiority from this table.

| Platform                    | Publicly documented strengths                                                                            | StreakBooks design response                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Dext                        | Header and optional line extraction, supplier coding groups, duplicate checks, statement matching        | Tenant supplier profiles, GL ranking, duplicate signals and statement reconciliation primitives    |
| Hubdoc                      | Capture, extraction and transaction publishing in Xero workflow                                          | Existing StreakBooks private Files/review workflow remains the intake/review host                  |
| Xero Smart Document Capture | Contact/date/due date/tax/total/reference/lines, existing transaction matching and mobile/email intake   | Evidence-bearing extraction plus accounting-specific validation and 2/3-way matching primitives    |
| AutoEntry                   | Configurable line item extraction and supplier statement matching/review                                 | Deterministic extraction and reconciliation functions; no metered API dependency in this core      |
| ABBYY Vantage               | Document classification, extraction skills, business rules, operator review and feedback loops           | Replaceable OCR contract, declarative rules, evidence and correction aggregation                   |
| Rossum                      | AI extraction, PO matching, business rules, suspicious-similarity detection and human exception handling | PO matching, duplicate/fraud signals and explicit exception results                                |
| Google Document AI          | Pretrained invoice parser with header and line-item entities                                             | Vendor-neutral adapter contract; no provider payload stored in the domain model                    |
| Azure Document Intelligence | Invoice entities and field confidence                                                                    | Existing optional integration; canonical confidence/evidence contract remains provider-independent |

Sources: [Dext supplier statements](https://help.dext.com/en/articles/183198-how-to-upload-and-manage-supplier-statements),
[Dext line item extraction](https://help.dext.com/en/articles/377044-how-to-use-line-item-extraction-in-dext),
[Xero Smart Document Capture](https://central.xero.com/0/article/About-Smart-Document-Capture),
[AutoEntry line item extraction](https://help.autoentry.com/en/articles/1312981-line-item-extraction),
[ABBYY Vantage API](https://vantage-us.abbyy.com/api/index.html),
[Rossum overview](https://rossum.ai/wp-content/uploads/2024/04/Coupa-Integration-Datasheet.pdf),
[Google Document AI processors](https://docs.cloud.google.com/document-ai/docs/processors-list),
[Azure invoice fields](https://learn.microsoft.com/en-us/connectors/formrecognizer).

## Accuracy, speed, reliability and scale benchmark protocol

The committed unit fixtures are generated test strings, not representative real customer documents.
`benchmarkIdp` reports exact header field accuracy, exact line-description precision/recall,
line-count accuracy when only counts are labelled, failed cases, per-field confidence, Brier score,
10-bin expected calibration error, and p50/p95/max local elapsed time for a caller-supplied gold
corpus. Failed extractions remain in expected-field and expected-line denominators; count-only labels
do not inflate line identity precision/recall. The included fixture checks those metrics and catches
regressions in labels, amounts, dates, tax, arithmetic, duplicate signals and matching; it cannot
estimate production extraction accuracy or compare the named vendors. The repository now has one
rights-cleared, public Portuguese invoice/receipt gold corpus and a small completed pilot as
described above. The corpus is single-company and language-specific; no stratified global gold
corpus, hands-on competitor accounts, or competitor API credentials are available, so no competitor
accuracy comparison, global quality claim, or performance-at-scale claim is made.

Before a superiority or production-readiness statement, obtain a rights-cleared corpus stratified by
country, language, digital/scanned quality, multi-page layout, supplier, tax regime and document kind.
Freeze a gold label set and score exact match per field, line-item precision/recall, amount/date
normalisation, abstention, calibration (Brier/ECE), exception recall, duplicate precision/recall,
review time, p50/p95 latency per page, memory/CPU, throughput under concurrency, retry/idempotency,
tenant isolation and recovery. Run each vendor and StreakBooks on the identical documents and
hardware/network envelope; record model/version, configuration, cost and processing location.
Use held-out suppliers and report confidence intervals. Never silently convert missing values into
correct predictions.

## Open-source and commercial release gates

The local follow-up pins PDF.js, Tesseract.js and the English trained-data package, and provides
redistribution notices. The trained-data npm metadata and upstream repository report different
licences; validate the exact redistributed weight's licence and provenance with release counsel,
retain an SBOM, and review all advisories before external distribution. Package manifests alone do
not establish model-weight redistribution rights. Original StreakBooks business logic remains
subject to the repository's contributor and employment IP chain-of-title.

Required next slices: extend reviewed correction memory to approved supplier IDs and verified tax treatment feedback;
self-hosted PDF/OCR worker adapters; queue retries/idempotency and malware/quota/retention controls;
line-item aware mapping to draft bills/expenses through existing APIs; allocation-aware statement and bank statement
matching; sales/banking
duplicate coverage; stronger fuzzy line matching and receipt/order-line identity; review and permission-aware workflows;
property-based and integration tests on real fixtures; packaging/API; SBOM and licence review;
authenticated staging; load and recovery tests; production deployment. The local visual map currently
uses PDF.js and browser canvas for source preview; keyboard interaction is available for evidence
buttons and page navigation, but screen-reader behavior and desktop/tablet/mobile layout have not had
a dedicated manual acceptance pass.
