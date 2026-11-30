# StreakBooks — Master roadmap

> Single source for delivery status. Created 2026-11-30 from `main` @ `7af0d77`. Detailed evidence lives in
> [PRODUCT_MODULE_INVENTORY](../product/PRODUCT_MODULE_INVENTORY.md), [SCREEN_INVENTORY](../product/SCREEN_INVENTORY.md),
> [MIGRATION_STATUS](./MIGRATION_STATUS.md), [SECURITY_REVIEW](../security/SECURITY_REVIEW.md),
> [KNOWN_ISSUES](../operations/KNOWN_ISSUES.md) and [RELEASE_LOG](../operations/RELEASE_LOG.md).
> Update the row of every module a PR touches.

## Completion states (never report one as another)

| Code  | State                          | Evidence required                                                                                    |
| ----- | ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| **I** | Implemented                    | Screens, server functions and database objects exist on `main`.                                      |
| **T** | Automated tests passed         | Unit + Postgres suite (RLS, cross-company, roles) + browser fixture tests green in CI.               |
| **S** | Authenticated staging verified | A real signed-in walkthrough on a non-production Supabase project. **Not possible yet: no staging.** |
| **R** | Released to production         | Merged to `main`, migration applied and verified, deployment READY.                                  |

`✅` done · `◐` partial · `✗` not done · `—` not applicable.

## Constraints in force

- Supabase Free plan for 1–2 months (owner decision). No backups/PITR/branching on production; no staging project slot.
- Every merge to `main` is a production release and applies migrations; the owner approves each merge that adds a migration.
- Bootstrap bundle budget 1,050,000 B (current 961,451 B). No budget increase without a separate review.

## Platform foundations

| Area                                        | I   | T   | S   | R   | Notes / next                                                                                                                                                                            |
| ------------------------------------------- | --- | --- | --- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-tenant isolation (RLS on every table) | ✅  | ◐   | ✗   | ✅  | RLS on all tables. Two-company suites exist for CoA, platform, billing, real estate, gym, messaging, HR; many modules still lack one.                                                   |
| MFA (aal2) enforcement                      | ✅  | ◐   | ✗   | ✅  | Enforced inside `is_company_member`/`has_company_permission`; restrictive `mfa_aal2_required` policy absent on CRM/HR/Nonprofit/POS/Payroll/Real Estate/Gym tables (relies on helpers). |
| Definer-function grants                     | ✅  | ✅  | —   | ✅  | SEC-01..03 fixed (#129); SEC-05 lint outstanding.                                                                                                                                       |
| Migration replay in CI                      | ✅  | ✅  | —   | —   | `test:full-replay:postgres` replays all migrations from empty.                                                                                                                          |
| Bundle budget                               | ✅  | ✅  | —   | ✅  | Route search parsers kept dependency-free (#136).                                                                                                                                       |
| Staging environment                         | ✗   | —   | —   | —   | Blocked by plan limits (see MIGRATION_STATUS).                                                                                                                                          |

## Accounting foundation (current priority, in order)

| #   | Module                                 | I   | T   | S   | R         | Gaps / next                                                                                                                                                                                                                                                                                         |
| --- | -------------------------------------- | --- | --- | --- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Chart of Accounts                      | ✅  | ✅  | ✗   | ✅ (#136) | Signed-in walkthrough pending staging.                                                                                                                                                                                                                                                              |
| 2   | Journal Entries                        | ◐   | ◐   | ✗   | ◐         | Posting, reversal, auto-reversal, recurring, CSV import live. **Missing:** saved drafts (owner chose a separate `journal_drafts` table: gap-free posted numbering, drafts for any date), duplicate action, dedicated two-company posting/reversal suite, revoke legacy table grants. **Next task.** |
| 3   | General Ledger                         | ◐   | ◐   | ✗   | ◐         | Report with running balance exists (`account_transactions`). Review opening balances, filters and export totals.                                                                                                                                                                                    |
| 4   | Trial Balance                          | ◐   | ◐   | ✗   | ◐         | Report exists; add debit = credit assertion tests and period filtering checks.                                                                                                                                                                                                                      |
| 5   | Accounting periods & closing           | ◐   | ◐   | ✗   | ◐         | Periods, locks, year-end close exist; no journey test.                                                                                                                                                                                                                                              |
| 6   | Financial reports (P&L, BS, Cash Flow) | ◐   | ◐   | ✗   | ◐         | Catalogue of 27 reports; verify TB = BS + P&L invariants and export totals.                                                                                                                                                                                                                         |
| 7   | Bank reconciliation                    | ◐   | ◐   | ✗   | ◐         | Matching/unmatching RPCs tested in isolation; import dedup and completion journey untested end-to-end.                                                                                                                                                                                              |
| 8   | Tax configuration & reporting          | ◐   | ◐   | ✗   | ◐         | Tax master and GL review suites in CI; country filing not certified (KI-08).                                                                                                                                                                                                                        |

## Customer-facing modules

| Module                                                                             | I   | T   | S   | R   | Gaps                                                        |
| ---------------------------------------------------------------------------------- | --- | --- | --- | --- | ----------------------------------------------------------- |
| Dashboard                                                                          | ◐   | ◐   | ✗   | ◐   | KPIs not proven to tie to reports.                          |
| Sales (customers, quotes, invoices, recurring, credit notes, receipts, statements) | ◐   | ◐   | ✗   | ◐   | Full lifecycle not exercised end-to-end against a database. |
| Purchases (vendors, bills, expenses, POs, payments, vendor credits)                | ◐   | ◐   | ✗   | ◐   | PO suite in CI; bill/payment lifecycle journey missing.     |
| Banking                                                                            | ◐   | ◐   | ✗   | ◐   | Live feeds need a provider (KI-09).                         |
| Inventory & stock accounting                                                       | ✗   | ✗   | ✗   | ✗   | Not implemented (KI-07); needs valuation/COGS design.       |
| POS                                                                                | ◐   | ◐   | ✗   | ◐   | Cash checkout for non-stock items; suite in CI.             |
| Projects                                                                           | ◐   | ✗   | ✗   | ◐   | Timesheets missing.                                         |
| HR & Payroll                                                                       | ◐   | ◐   | ✗   | ◐   | Payroll suites partly without runner; SEC-09 grants open.   |
| Documents, notifications, approvals                                                | ◐   | ◐   | ✗   | ◐   | Documents suite in CI.                                      |
| Organisation, users, roles, permissions                                            | ◐   | ◐   | ✗   | ◐   | Firm access suite in CI.                                    |

## Industry modules

| Module                                                    | PR           | I   | T   | S   | R   | Status                                                                                                                                  |
| --------------------------------------------------------- | ------------ | --- | --- | --- | --- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Real Estate (foundation)                                  | merged       | ◐   | ✅  | ✗   | ✅  | Suite in CI.                                                                                                                            |
| Real Estate hierarchy guards                              | #115         | ✅  | ◐   | ✗   | ✗   | Migration renumbered to `20261130150000`; CI re-run; awaiting owner approval to merge.                                                  |
| Gym & Fitness                                             | #113         | ✅  | ◐   | ✗   | ✗   | `main` merged, migration renumbered to `20261130160000`, gym suite added to CI. Authenticated walkthrough not possible without staging. |
| Education                                                 | #124 (draft) | ◐   | ◐   | ✗   | ✗   | Keep draft until Education gates pass; 14 migrations must be renumbered before release.                                                 |
| Nonprofit, Property Management, CRM                       | merged       | ◐   | ◐   | ✗   | ◐   | Foundations only.                                                                                                                       |
| Retail, Hospitality, Professional Services, Manufacturing | —            | ✗   | ✗   | ✗   | ✗   | Not started; delivered through industry packages (below).                                                                               |

## Central platform administration & entitlements

| Capability                                               | I   | T   | S   | R         | Notes                                                                                                                                              |
| -------------------------------------------------------- | --- | --- | --- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global feature catalogue, rollouts, plan features        | ✅  | ✅  | ✗   | ✅ (#126) | Kill switch approval-gated.                                                                                                                        |
| Subscription plans, versions, pricing, coupons, partners | ◐   | ✅  | ✗   | ◐         | Billing suites (561+ checks) in CI.                                                                                                                |
| Industry management & industry packages                  | ✗   | ✗   | ✗   | ✗         | Design needed: industry → module/feature eligibility on the existing catalogue (Decision 001: no second catalogue).                                |
| Add-ons                                                  | ◐   | ◐   | ✗   | ◐         | Review against plan catalogue.                                                                                                                     |
| Promotions & promo codes                                 | ◐   | ◐   | ✗   | ◐         | Coupons exist; campaign controls to review.                                                                                                        |
| Trials & extensions, complimentary access                | ◐   | ◐   | ✗   | ◐         | Entitlement overrides with approval exist.                                                                                                         |
| Customer subscription admin screen                       | ◐   | ◐   | ✗   | ◐         |                                                                                                                                                    |
| Central entitlement engine (single evaluator)            | ◐   | ◐   | ✗   | ◐         | Plan + overrides + rollouts + kill switch exist; industry eligibility, add-ons and usage limits to be unified and enforced server-side and in RLS. |

## Design system adoption

| Area                                                                     | Status                                                                 |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Shared shells (`ListWorkspace`, `RecordWorkspace`, `PageHeader`, tokens) | Exist; `check:workspace` reports 395 surfaces composing shared chrome. |
| Modules with `premiumStatus: partial/in-progress`                        | All registry modules; none marked complete.                            |
| Visual coverage gate                                                     | `check:visual-coverage` fails on `main` (KI-13).                       |

## Sequence

1. ~~Migration reconciliation and pending PRs~~ — #115 and #113 released; #124 stays draft (renumber before release).
2. Journal Entries completion (drafts, duplicate, suite, grant hygiene).
3. General Ledger → Trial Balance → Periods/closing → Financial reports → Bank reconciliation → Tax foundations.
4. Entitlement engine unification and industry management.
5. Customer-facing module completion by lifecycle journeys; inventory design.
6. Staging (when the owner approves a plan or frees a project) and authenticated walkthroughs for every released module.
