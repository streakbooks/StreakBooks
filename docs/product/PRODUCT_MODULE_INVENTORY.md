# StreakBooks — Product module inventory

> **As of:** 2026-11-30 · `main` @ `1c2d46f` · Sources: `src/lib/modules/registry.ts`, `src/routes/**` (209 route files), `src/lib/**` (server functions and unit tests), `tests/integration/*.sql`, `scripts/test-*-postgres.mjs`, `.github/workflows/quality.yml`, `e2e/**`, module notes and the hosted schema (read-only).
>
> Companion files: [SCREEN_INVENTORY.md](./SCREEN_INVENTORY.md) (every route), [../architecture/PROJECT_CONTEXT.md](../architecture/PROJECT_CONTEXT.md), [../security/SECURITY_REVIEW.md](../security/SECURITY_REVIEW.md), [../operations/KNOWN_ISSUES.md](../operations/KNOWN_ISSUES.md).
> Earlier registers this file supersedes as the index (they stay as history): `docs/ui/ALL-MODULES-RELEASE-ACCEPTANCE.md` (2026-11-07), `docs/premium-ui/GAP_REGISTER.md`, `docs/FULL_COVERAGE_GAP_REGISTER.md`.

## How modules are classified

| Status                         | Meaning                                                                                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Production-ready**           | UI, backend, permissions, validation, persistence, error handling and tests work together **and** the main workflow passed authenticated staging. _No module qualifies yet._ |
| **Implemented — incomplete**   | Real screens and backend exist and are tested in isolation, but gaps are recorded below and/or the main workflow has not passed authenticated staging.                       |
| **UI-only** / **Backend-only** | Only one side exists.                                                                                                                                                        |
| **Not implemented**            | No screens or backend.                                                                                                                                                       |
| **Blocked — external**         | Needs a third-party integration or credentials not available.                                                                                                                |

**Migration replay:** `test:full-replay:postgres` replays all 412 migrations onto an empty Postgres (Supabase platform objects stubbed) and runs 10 suites that need the complete schema (helper search paths, budgets readiness, HR ×2, payroll idempotency, advisors, action centre ×2, messaging ×2).

**Why no module is production-ready:** there is no staging database (only the production project `qugoaaizclvkzesptovm`), so no workflow has been exercised end-to-end with real sign-ins, MFA and RLS. CI proves static checks, unit tests, isolated Postgres suites and browser fixtures with stubbed server functions — not live behaviour. `src/lib/modules/registry.ts` itself marks no module `verified` (10 `in-progress`, 27 `partial`).

**Evidence columns:** _Routes_ = route files; _Fns_ = `createServerFn` calls in the owning `src/lib/<domain>`; _Unit_ = `*.test.ts(x)` files there; _PG_ = Postgres integration suites (✅ in CI · ⏳ added to CI by PR #130 (`4362ee0`) · ❌ exists but no CI runner).

## Summary

| #   | Module (directive)                   | Repo module(s)                                                            | Status                                                         | Routes | Fns     | Unit    | PG                                                                                                        |
| --- | ------------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------- | ------ | ------- | ------- | --------------------------------------------------------------------------------------------------------- |
| A   | Dashboard                            | `dashboard`                                                               | Implemented — incomplete                                       | 1      | 1       | 6       | —                                                                                                         |
| B   | Sales                                | `sales` (+ `recurring`)                                                   | Implemented — incomplete                                       | 29     | 54 + 13 | 24 + 5  | ✅ accounting-workflows, contact-numbering                                                                |
| C   | Purchases & expenses                 | `purchases`, `expense-management`                                         | Implemented — incomplete                                       | 31 + 3 | 80 + 85 | 40 + 27 | ⏳ purchase-orders (20 suites), ✅ expense settings ×5                                                    |
| D   | Accounting                           | `accounting`, `recurring-journals`, `budgets`, `fixed-assets`, `projects` | Implemented — incomplete                                       | 8      | 133     | 101     | ✅ accounting-workflows, ⏳ correction-maker-checker, ❌ budget-release-readiness, fixed-assets-import ×2 |
| E   | Banking                              | `banking`                                                                 | Implemented — incomplete; **feeds blocked — external**         | 16     | 44      | 25      | ✅ coding memory ×3                                                                                       |
| F   | Tax                                  | `tax`                                                                     | Implemented — incomplete                                       | 1      | 20      | 18      | ✅ tax master ×6, ❌ tax GL review ×3                                                                     |
| G   | Inventory & items                    | `products-services`, `pos`                                                | Items: implemented — incomplete; **stock: not implemented**    | 4      | 37      | 16      | ✅ pos ×3                                                                                                 |
| H   | Customer & vendor management         | `contacts`, `crm`                                                         | Implemented — incomplete                                       | 9      | 69      | 30      | ✅ contact-numbering                                                                                      |
| I   | Reports & analytics                  | `reports`                                                                 | Implemented — incomplete                                       | 3      | 61      | 49      | —                                                                                                         |
| J   | Documents & files                    | `files`, `documents`                                                      | Implemented — incomplete                                       | 3      | 64      | 20      | ⏳ documents-review                                                                                       |
| K   | Organisation & company               | `settings`, `onboarding`                                                  | Implemented — incomplete                                       | 3      | 46      | 34      | ✅ settings ×10                                                                                           |
| L   | Users, roles & permissions           | `settings` (members/roles), `profile`, `invite`                           | Implemented — incomplete                                       | 3      | (in 46) | (in 34) | ✅ organisation-config-rpc-security                                                                       |
| M   | Subscription & billing               | `billing`, `pricing`                                                      | Implemented — incomplete; **live payments blocked — approval** | 3      | 96      | 43      | ✅ billing-01…11 (561 checks)                                                                             |
| N   | Platform administration              | `platform`                                                                | Implemented — incomplete                                       | 5      | 31      | 36      | ✅ platform ×4                                                                                            |
| O   | Notifications & communication        | `action-center`, `messages`, communication                                | Implemented — incomplete                                       | 3      | 54      | 29      | ❌ action-center ×2, messaging ×2                                                                         |
| P   | Onboarding                           | `onboarding`, `auth`                                                      | Implemented — incomplete                                       | 7      | —       | —       | —                                                                                                         |
| Q   | Audit & compliance                   | reports `audit-log`, platform audit                                       | Implemented — incomplete                                       | (in I) | —       | —       | ✅ platform-security, audit hash chains                                                                   |
| —   | Payroll                              | `payroll`                                                                 | Implemented — incomplete                                       | 12     | 35      | 27      | ❌ basic-payroll ×3, payroll idempotency                                                                  |
| —   | HR                                   | `hr`                                                                      | Implemented — incomplete (foundation)                          | 3      | 83      | 2       | ❌ hr ×3                                                                                                  |
| —   | Practice (firm, accountant, portals) | `firm`, `accountant`, `portal`                                            | Implemented — incomplete                                       | 21     | 125     | 28      | ✅ firm-access, ⏳ accountant ×2, ❌ portal-invitation (✅ via workflows)                                 |
| —   | Advisors marketplace                 | `advisors*`                                                               | Implemented — incomplete                                       | 27     | 70      | 11      | ❌ advisors-foundation-security                                                                           |
| —   | Vertical modules                     | `property-management`, `nonprofit`, `real-estate`                         | Implemented — incomplete (foundations)                         | 6      | 83      | 15      | ✅ nonprofit ×2, ⏳ real-estate                                                                           |
| —   | Platform tools                       | `app-store`, `developer`, `ai-assistant`                                  | Implemented — incomplete                                       | 6      | 35      | 29      | —                                                                                                         |

## Module detail

Each entry: **screens** (see SCREEN_INVENTORY for URLs) · **backend** · **data** · **permissions** · **integrations** · **outstanding** · **acceptance criteria** (what "complete" means for this module).

### A. Dashboard — Implemented — incomplete

- **Screens:** `/` business overview with bookkeeping-attention panel (`docs/ui/ADVANCED_DASHBOARD_BOOKKEEPING_ATTENTION_20261103.md`).
- **Backend:** `src/lib/dashboard` (1 server function, 6 unit test files); figures come from posted-ledger reporting RPCs.
- **Outstanding:** registry status `partial`; no fiscal-year selector or role-specific dashboard verified; no authenticated check that KPIs equal the Trial Balance for the same period.
- **Acceptance:** every KPI ties to a report (P&L, aged AR/AP, bank balances) for the same company, period and basis; empty company shows guided empty states; no fabricated metrics; desktop/tablet/mobile and axe-clean.

### B. Sales — Implemented — incomplete

- **Screens:** overview, customers (via Contacts), quotes, invoices (list, new, detail, edit), recurring invoices, credit notes, receipts/payments, statements, reminders; 29 route files.
- **Backend:** `src/lib/sales` (54 fns), `src/lib/recurring` (13); RPCs for save/approve/void/credit/receipt allocation (`sales_ar_*` migrations), posted-document guard, quote-conversion pricing provenance, share links, email outbox.
- **Data:** `sales_invoices`, `sales_invoice_lines`, `sales_credit_notes`, `sales_receipt_allocations`, recurring templates.
- **Permissions:** company permissions (`has_company_permission`) + RLS + MFA policies.
- **Outstanding:** sales orders not found as a distinct document; invoice e-mail delivery depends on provider configuration; full lifecycle (draft → post → send → partial receipt → credit) not exercised against a real database end-to-end in CI (isolated suites only).
- **Acceptance:** posting creates one balanced journal; duplicate submission is idempotent; partial and over-allocation are refused server-side; void/credit reverse rather than edit; PDF matches the posted document; history shows each state change.

### C. Purchases & expenses — Implemented — incomplete

- **Screens:** suppliers, bills (new workspace, approval), purchase orders and requisitions, goods receipt, supplier payments and batches, supplier credits, statements; expense claims, receipts, approvals, mileage, per diem, cards, petty cash, advances, reimbursements.
- **Backend:** `src/lib/purchases` (80 fns), `src/lib/expenses` (85 fns); PO lifecycle RPCs with race protection; bill void-by-date; expense posting and reimbursement.
- **Tests:** purchase-orders harness (106 assertions incl. 5 concurrent races) — **not in CI until PR #130**; expense settings suites in CI.
- **Outstanding:** expense claim → posting → reimbursement journey not covered by a Postgres suite; supplier-document upload journey not exercised live.
- **Acceptance:** bill posting/payment/partial payment balanced and idempotent; three-way PO/receipt/bill controls hold under concurrency; attachments tenant-isolated; due-date tracking drives aged payables.

### D. Accounting — Implemented — incomplete

- **Screens:** `/accounting` tabs: chart of accounts, industry COA library, journals, post journal, periods, close, ledger health, exceptions, conversion balances, FX, corrections, deferrals, cash classification; `/recurring-journals`; budgets; fixed assets (dashboard, register, depreciation, types, bill review, reconciliation); projects (no timesheets).
- **Backend:** `src/lib/accounting` (79 fns, 69 unit test files — the largest suite), `post_journal` hardened write path, period locks, reversal on date, FX realised/unrealised, maker-checker corrections, ledger health checks (8).
- **Chart of Accounts (2026-11-30):** list (search, class/status/balance filters, sort, tree/flat, virtualised rows, CSV export, import, starter charts, copy from another company, merge, bulk archive) plus a new **account detail page** (`/accounting/accounts/$accountId`: balance today, financial-year movement, facts, parent/sub-accounts, paged transactions with opening/running/closing balance, full change history) and **restore** of archived accounts. Database: kind→class/normal-balance mapping, unique code per company, parent same class/company/no cycles, retype locked once posted, archive guards (balance, current-year activity, active children, recurring invoices, bank rules), restore blocked under an archived parent, audit trigger snapshots every editable field with ARCHIVE/RESTORE actions; `coa_audit_log` append-only. Evidence: `tests/integration/coa-accounts-security.sql` (45 checks, two tenants, roles, MFA) on the full replay; `e2e/ui/account-detail.spec.ts` (fixture). Not yet: real signed-in staging run, screenshots.
- **Outstanding:** opening balances and year-end close exist but have no authenticated journey test; `budget-release-readiness` and fixed-asset import suites have no runner; Projects timesheets missing (registry note).
- **Acceptance:** every posting balanced (debits = credits per currency), immutable once posted, reversals dated and linked, period locks enforced server-side, Trial Balance = Balance Sheet + P&L, FX never assumes 1:1 (README rule).

### E. Banking — Implemented — incomplete; feeds blocked — external

- **Screens:** accounts, transactions, reconcile, cash coding, transfers, bank documents, rules, import (CSV/OFX/QFX/QIF), feeds.
- **Backend:** `src/lib/banking` (44 fns); matching, unmatching, reconciliation and transfer RPCs; coding memory (suites in CI).
- **Blocked:** live bank feeds need a feed provider integration and credentials.
- **Outstanding:** import dedup and reconciliation completion verified only in unit/isolated tests and the local-API fixture (`test:banking:local-*`, not in CI).
- **Acceptance:** imports reject malformed files and duplicates; reconciliation cannot complete with an unexplained difference; adjustments require permission and are journaled; history preserved.

### F. Tax — Implemented — incomplete

- **Screens:** `/tax` tabs: overview, registration, returns, rates, codes, mappings, packs.
- **Backend:** `src/lib/tax` (20 fns); multi-country tax packs, posted-history guard, returns; tax master suites in CI.
- **Outstanding:** README: country filing (US sales tax, UK VAT/MTD, AU GST/BAS, NZ GST) **not certified**; tax GL review suites have no runner.
- **Acceptance:** inclusive/exclusive maths and rounding per regime; historical returns stable after rate changes; reports reconcile to tax control accounts.

### G. Inventory & items — Items implemented — incomplete; stock not implemented

- **Screens:** `/products-services` catalogue, categories, price lists (quantity/date/discount rules); POS register (non-stock items only).
- **Not implemented:** stock quantities, locations, movements, valuation, low-stock alerts. `billing_features.inventory` is `coming_soon`; decision required before building (accounting model for COGS/valuation).
- **Acceptance (items):** price-list resolution deterministic and recorded on documents (pricing provenance).

### H. Customer & vendor management — Implemented — incomplete

- **Screens:** contacts directory (all/customers/suppliers/both/recent/updated/inactive/archived), contact detail with interactions timeline and follow-ups, import, merge; CRM leads, opportunities, pipeline, campaigns, territories.
- **Outstanding:** credit limits not found as an enforced control; CRM is a foundation (registry note).
- **Acceptance:** atomic numbering (suite ✅), merge preserves history, statements and balances match AR/AP ageing.

### I. Reports & analytics — Implemented — incomplete

- **Screens:** `/reports` (standard, home, custom, management, packs, adviser, drafts, published, archived, schedules, templates) with 27 catalogue reports incl. P&L, Balance Sheet, Trial Balance, cash flow (direct proxy and indirect), equity, GL, aged AR/AP, tax summary, audit trail, budget vs actual, asset register.
- **Outstanding:** README: screen exports often cover loaded rows only; inventory reports absent.
- **Acceptance:** drill-down to source documents; exports reproduce the report totals; filters never alter opening/closing balances (ARCHITECTURE invariant 5).

### J. Documents & files — Implemented — incomplete

- **Screens:** `/files` (+ review queue), `/documents` records, attachments on documents, email inbox, recycle bin.
- **Backend:** `src/lib/documents` (64 fns); storage buckets per company; review workflow (suite ⏳ PR #130); retention cleanup.
- **Acceptance:** signed URLs only; size and type validation server-side; cross-tenant access refused (storage policies reviewed in SECURITY_REVIEW).

### K/L. Organisation, company, users, roles — Implemented — incomplete

- **Screens:** `/settings` (route-first grouped workspace, decision 011), company identity, currencies, lock policy, workflow/reminder/tax/expense/payroll settings, members and roles, invitations (`/invite`, `/firm-invite`), `/profile` (MFA, appearance), `/onboarding`.
- **Backend:** `src/lib/settings` (46 fns) with compare-and-swap and audit on every settings write (suites ✅).
- **Outstanding:** company switching and invite expiry verified only in unit tests; no authenticated multi-tenant browser journey.
- **Acceptance:** least privilege by default; no self-escalation; invites expire and are single-use; MFA required where policy says.

### M. Subscription & billing — Implemented — incomplete

- **Screens:** `/pricing`, checkout (Stripe/Razorpay hosted), `/settings` billing, plan change, UPI migration banner, invoices.
- **Backend:** `src/lib/billing` (96 fns); provider-locked subscriptions, webhooks (`src/server.ts`, `providers/*.server.ts`), webhook retry cron, proration store, coupons, partners, API v1 (OpenAPI).
- **Security:** SEC-01 (billing migration RPCs open to signed-in users) — fixed by PR #129 (`903706b`), verified in production.
- **Blocked:** live keys and real payments require explicit approval; sandbox suites exist (`test:billing:sandbox:*`).
- **Acceptance:** entitlements change only from verified webhooks; idempotent event handling; provider lock preserved; failure/recovery states visible to the customer.

### N. Platform administration — Implemented — incomplete

- **Screens:** `/platform` sections (overview, businesses, users, firms, subscriptions, billing, features, approvals, roles, support, monitoring, notifications, audit, settings), `/platform/billing`, `/platform/operations`, `/platform/automation`.
- **In review:** PR #126 adds plan-feature administration and rollouts (75 DB checks, 17 unit, 12 browser tests); not merged (production release + migration).
- **Acceptance:** owner/finance/support separation enforced in the database; kill switches approval-gated; every action audited in the hash chain.

### O. Notifications & communication — Implemented — incomplete

- **Screens:** `/notifications` action centre, `/messages` (feature-flagged), notification preferences, scheduled digests, email outbox.
- **Outstanding:** action-centre and messaging suites have no runner (SEC-02 found in messaging audit helper); delivery retry verified only in isolated workers suite.
- **Acceptance:** idempotent scheduling, no duplicate notifications, per-user preferences honoured, delivery status visible.

### P. Onboarding — Implemented — incomplete

- **Screens:** `/auth`, `/forgot-password`, `/reset-password`, `/onboarding`, `/invite`.
- **Outstanding:** guided checklist (company → COA → currency/fiscal year → first contact → first invoice → first bank account) not verified as one journey.

### Q. Audit & compliance — Implemented — incomplete

- **Screens:** Reports → Audit Trail, record activity/notes, platform audit (hash-chained, immutable).
- **Outstanding:** security-event view for company admins not found; audit export coverage unverified.

### Other modules

| Module                                         | Notes from registry / evidence                                                                         | Outstanding                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Payroll                                        | "Basic Global Payroll — not a claim of full multi-jurisdiction statutory compliance."                  | Payroll suites (3 + idempotency) have no runner; statutory filing out of scope.    |
| HR                                             | "HR-01/02 foundation … Not production-ready."                                                          | 83 fns but 2 unit test files; HR suites have no runner.                            |
| Property management                            | "PM-01 foundation … Not production-ready for statements/payouts."                                      | Statements, payouts.                                                               |
| Nonprofit                                      | "Not production-ready: payment gateways, statutory filing and full portals remain inactive."           | Gateways (blocked — external), filing.                                             |
| Real estate                                    | "Portals, construction contracts, escrow and statutory packs are not built." PR #115 open (hierarchy). | Escrow, portals; suite ⏳ PR #130.                                                 |
| POS                                            | "Cash checkout for non-stock catalogue items … migration not live until separately authorized."        | Stock (see G).                                                                     |
| Practice (firm, accountant, portals, advisors) | Large surface (≈195 fns).                                                                              | Advisors and portal suites partly unrun.                                           |
| App store, developer, AI assistant             | `partial`.                                                                                             | Third-party consent flows need live verification.                                  |
| Open PRs not yet in `main`                     | #113 Gym & fitness, #115 Real-estate hierarchy, #123 Supabase env loading, #124 Education (draft)      | Each needs review against this inventory before merge; not assessed in depth here. |

## Recommended order of work (risk first)

1. **Security fixes** — PR #129 (SEC-01..03) done (`903706b`); next: leaked-password protection (approval) and the SEC-05 definer lint.
2. **Regression net** — PR #130 done (`4362ee0`); next: runners for the ❌ suites (payroll, HR, messaging, action centre, budgets, fixed assets, tax GL review, advisors).
3. **Staging** — Supabase preview branch for authenticated journeys (see `../operations/DEPLOYMENT.md`).
4. **Core accounting journeys on staging** — chart of accounts → contacts → invoice → receipt → bill → payment → journal → TB/BS/P&L → bank reconciliation → tax return, as Playwright journeys against staging.
5. **PR #126** release (feature administration).
6. **Inventory (stock)** — design decision first (valuation method, COGS posting).
