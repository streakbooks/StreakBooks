# StreakBooks IDP Engine — architecture and benchmark plan

Status: provider-neutral accounting intelligence core integrated with the existing optional Azure
invoice OCR result flow. Self-hosted OCR runtimes, persisted tenant learning, standalone capture
workflows and benchmark superiority are not production verified.

## Product boundary

`src/lib/documents/idp` owns original provider-neutral contracts and deterministic accounting
logic. OCR vendors and self-hosted OCR workers must adapt into `OcrResult`; StreakBooks extraction,
validation, evidence, supplier matching, coding hints, duplicate detection, matching and rules
operate on that canonical format. This separation supports the accounting app and later API or
self-hosted distributions without making a cloud OCR service mandatory. Existing Azure OCR remains
an optional integration and continues to require explicit user consent.

The engine is a suggestion and exception layer. It does not approve reviews, create bills, post
journals or mutate accounting records. Consumers must retain tenant scoping and use the existing
permission, review, authorisation, posting and RLS boundaries. Supplier history and correction
events must be loaded and persisted within one company; never train across tenants by default.

## Capability status

| Capability                             | Local core                                                                                    | Production status / evidence                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Multi-engine OCR consensus             | Adapter contract, parallel isolation and consensus                                            | No bundled local OCR runtime; only the existing opt-in Azure provider is wired to live documents   |
| PDF parsing and scanned pages          | Canonical per-page OCR output contract; Azure page lines/polygons are normalized on return    | No self-hosted PDF text or scanned-page runtime yet                                                |
| Classification and invoice headers     | Deterministic text heuristics with page evidence displayed in the review panel                | Unit fixtures only; multilingual coverage incomplete                                               |
| Line items and tax                     | Layout-preserving row heuristics, global currency exponents for a curated set, explicit rates | Unit fixtures only; complex tables, jurisdiction tax rules and invoice formats need corpus testing |
| Supplier recognition and GL prediction | Tenant-provided aliases/history with reasoned scores                                          | Pure functions only; no RLS-backed persistence/UI                                                  |
| Learning from corrections              | Tenant-scoped aggregation primitive                                                           | No consent, retention, database audit or reviewer workflow yet                                     |
| Fraud and duplicate signals            | Identical file/reference/amount/date and bank-change/outlier signals                          | Heuristic candidates; no write controls or live cross-module index                                 |
| 2-way / 3-way PO matching              | Quantity, unit-price and receipt checks                                                       | Pure functions; no database workflow integration                                                   |
| Supplier statement reconciliation      | One-to-one candidate matching, missing bills and bills absent from statement                  | Pure functions; no statement OCR workflow                                                          |
| Rules and exceptions                   | Restricted declarative operators and three bounded actions                                    | Pure functions; no settings editor, permission or audit table                                      |
| Field confidence and visual mapping    | Confidence, method, page text, engine IDs and optional polygons; page evidence shown in panel | Evidence list exists; PDF/image polygon overlay and page navigation remain pending                  |
| Standalone API / SaaS / white label    | Adapter boundary can be packaged independently                                                | No API deployment, auth tenant model, SLA, licensing or packaging implemented                      |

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
`benchmarkIdp` reports exact header field accuracy, exact line-description precision/recall, failed
cases and p50/p95/max local elapsed time for a caller-supplied gold corpus. The included fixture
checks those metrics and catches regressions in labels, amounts, dates, tax, arithmetic, duplicate
signals and matching; it cannot estimate production extraction accuracy or compare the named vendors.
The repo currently has no approved, de-identified, rights-cleared gold corpus or competitor
accounts/API credentials, so no real-world quality or speed benchmark is claimed.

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

No new runtime library was added by this core. Before choosing PDF/OCR/model dependencies, review
the exact package and model-weight licence, redistribution terms, notices, model acceptable-use
terms, transitive licence closure, security advisories, privacy and artifact provenance. Keep an
SBOM and notices per release. Apache/MIT package licensing alone does not establish the model
weights are commercially distributable. Core business logic and code remain original StreakBooks
work, subject to the repository's contributor and employment IP chain-of-title.

Required next slices: self-hosted PDF/OCR worker adapters; tenant-isolated result/evidence/correction
schema with RLS and append-only audit; private visual polygon overlay; queue retries/idempotency and
malware/quota/retention controls; mapping to draft bills/expenses through existing APIs; review and
permission-aware workflows; property-based and integration tests on real fixtures; packaging/API;
SBOM and licence review; authenticated staging; load and recovery tests; production deployment.
