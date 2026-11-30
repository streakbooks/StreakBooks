# StreakBooks — Product capability matrix

> Assessed 2026-11-30 against `main` @ `7be3bc7` (416 migrations, 562 tables) plus open PR #140.
> Evidence counts come from the repository (`src/routes`, `src/lib/**/*.functions.ts`, unit tests,
> `tests/integration`) and a full migration replay. Status vocabulary and the four release states
> (Implemented · Tests · Staging · Released) are defined in
> [STREAKBOOKS_MASTER_ROADMAP](../engineering/STREAKBOOKS_MASTER_ROADMAP.md).
> A route or table is **not** evidence of a working workflow; "working" below means the
> server/database operation exists and an automated test exercises it.

## Status legend

| Code  | Meaning                                                                          |
| ----- | -------------------------------------------------------------------------------- |
| **W** | Workflow works end to end and has database-level tests                           |
| **P** | Partially working — core operations exist; journeys, tests or screens incomplete |
| **U** | UI exists, backend thin or unverified                                            |
| **B** | Backend exists, UI missing or minimal                                            |
| **N** | Not implemented                                                                  |
| **C** | Coming soon (flagged in catalogue)                                               |

## 1. Customer application — capability map

| Area       | Capability                                                                                        | Status               | Evidence (routes · server fns · unit tests · DB suites)    | Key gaps                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Core       | Dashboard                                                                                         | P                    | 1 route · 1 fn · 6 tests                                   | KPIs not proven to tie to reports; widgets not configurable        |
| Core       | Companies, switching, multi-company                                                               | P                    | company fns 8 · CompanySwitcher                            | Company lifecycle (archive/close) journey untested                 |
| Core       | Users, roles, permissions, invitations                                                            | P                    | role_permissions catalogue; firm-access suite              | Custom roles not supported; invitation journey untested end to end |
| Core       | Business settings                                                                                 | P                    | 46 fns · 34 tests · 5 suites                               | Settings capability registry marks many fields `partial`           |
| Core       | Documents                                                                                         | P                    | 64 fns · 20 tests · 1 suite                                | Storage policies covered; retention journey untested               |
| Core       | Notifications / Action Center                                                                     | P                    | 3 fns · 7 tests · 2 suites                                 | Delivery channels depend on providers                              |
| Core       | Approvals                                                                                         | P                    | Corrections, expenses, platform approvals exist separately | No shared approval engine                                          |
| Core       | Audit history                                                                                     | P                    | Per-module audit tables (CoA, platform, billing, drafts)   | No unified company audit view                                      |
| Core       | Global search                                                                                     | P                    | 1 fn · 3 tests                                             | Coverage of modules incomplete                                     |
| Accounting | Chart of Accounts                                                                                 | **W**                | #136 · 45-check suite                                      | Staging walkthrough                                                |
| Accounting | Journal entries & drafts                                                                          | **W** (PR #140 open) | 56-check suite + concurrency                               | Release approval; MAX+1 numbering race                             |
| Accounting | General Ledger                                                                                    | P                    | `account_transactions` RPC, report                         | Dedicated suite; opening-balance consistency                       |
| Accounting | Trial Balance                                                                                     | P                    | report exists                                              | Debit = credit invariant tests, period filters                     |
| Accounting | Opening balances                                                                                  | P                    | conversion balances + reversal                             | Journey test                                                       |
| Accounting | Periods & closing                                                                                 | P                    | periods, locks, year-end                                   | Close/lock journey suite                                           |
| Accounting | P&L / Balance Sheet / Cash flow                                                                   | P                    | 27 catalogue reports · 61 fns · 49 tests                   | TB = BS + P&L invariant suite; export totals                       |
| Accounting | Fixed assets & depreciation                                                                       | P                    | 14 fns · 14 tests · 2 suites                               | Disposal journey                                                   |
| Accounting | Budgets                                                                                           | P                    | 22 fns · 16 tests · 1 suite                                | —                                                                  |
| Sales      | Customers, quotes, invoices, recurring, credit notes, receipts, allocation, statements, reminders | P                    | 29 routes · 54+13 fns · 24 tests                           | Full lifecycle journey on a real database; reports                 |
| Purchases  | Vendors, bills, POs, expenses, payments, credits, statements                                      | P                    | 31 routes · 80+85 fns · 67 tests · 21 suites               | Bill → payment journey; vendor statements                          |
| Banking    | Accounts, transactions, import, categorisation, reconciliation                                    | P                    | 16 routes · 44 fns · 25 tests · banking suite              | Live feeds (provider); reconciliation completion journey           |
| Tax        | Rates, codes, calculations, returns, country packs                                                | P                    | 20 fns · 18 tests · 9 suites                               | Filing not certified per country (KI-08)                           |
| Inventory  | Stock items, locations, movements, valuation, COGS                                                | **N**                | items only (products 26 fns)                               | Design decision: valuation method and COGS posting                 |
| POS        | Registers, sales, refunds, cash drawer                                                            | P                    | 11 fns · 6 tests · 3 suites                                | Non-stock only until inventory exists                              |
| Projects   | Projects, costing, timesheets                                                                     | U                    | 4 fns · 2 tests                                            | Timesheets missing; costing partial                                |
| HR         | Employees, attendance, leave, lifecycle                                                           | P                    | 83 fns · 2 tests · 3 suites                                | Unit test depth very low                                           |
| Payroll    | Runs, payslips, payments                                                                          | P                    | 35 fns · 27 tests · 2 suites                               | SEC-09 grants; suites partly without CI runner                     |

## 2. Industry capability matrix

| Industry              | Module / package today                  | Status           | Shared foundations reused | Missing                                 |
| --------------------- | --------------------------------------- | ---------------- | ------------------------- | --------------------------------------- |
| General Business      | Core modules                            | P                | all                       | —                                       |
| Education             | PR #124 (draft, 14 migrations)          | U/B (unreleased) | ledger, contacts, sales   | Release gates; renumber migrations      |
| Real Estate           | `/real-estate` (foundation + hierarchy) | P                | `post_journal`, contacts  | Portals, contracts, escrow              |
| Property Management   | `/property-management`                  | P                | ledger                    | Statements/payouts not production-ready |
| Gym & Fitness         | `/gym` (released #113)                  | P                | ledger, deferred revenue  | Card acquiring, access hardware         |
| Nonprofit             | `/nonprofit`                            | P                | ledger, fund tags         | Gateways, statutory filing              |
| Retail                | POS + products                          | P (partial)      | POS, sales                | Inventory (N)                           |
| Hospitality           | —                                       | N                | —                         | Whole package                           |
| Professional Services | Projects (U), firm/accountant           | U                | sales, time               | Timesheets, WIP billing                 |
| Manufacturing         | —                                       | N                | —                         | Depends on inventory, BOM               |

**Structural gap:** there is no industry model. Industry-specific behaviour is enabled per module (`gym_settings`, `realestate_settings`, `nonprofit` organisation kind, `organisation_features`). `coa_industries` only seeds charts of accounts. Eligibility is therefore hard-wired per module, which the target architecture replaces (see [ENTITLEMENTS_AND_PLATFORM_ADMIN](../architecture/ENTITLEMENTS_AND_PLATFORM_ADMIN.md)).

## 3. Platform administration capability matrix

| Capability                                                                                                     | Status | Evidence                                                                               | Gap                                               |
| -------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Feature catalogue (41 features: module / add_on / limit), dependencies, rollouts, kill switch (approval-gated) | **W**  | #126, `billing_features`, `feature_dependencies`, `feature_rollouts`                   | Usage analytics per feature                       |
| Plans, versions, prices, plan features, publish/archive                                                        | **W**  | billing suites (11), plan feature matrix                                               | Industry eligibility per plan                     |
| Country pricing, provider routing (Razorpay India / Stripe international)                                      | **W**  | billing suites, country pricing admin                                                  | —                                                 |
| Coupons / promotions                                                                                           | P      | `CouponsAdmin`, `platform_promotions`                                                  | Industry-specific and first-cycle rules to verify |
| Trials (policy, country rules, extensions, reminders)                                                          | P      | `TrialManagementAdmin`, trial tables                                                   | Industry-specific trials                          |
| Add-ons                                                                                                        | P      | `billing_addons` (price catalogue only)                                                | Add-on → feature mapping, activation/expiry       |
| Customer subscription admin, Customer 360, access grants                                                       | P      | `PlatformCustomer360`, `SubscriptionAccessAdmin`, `platform_subscription_admin_detail` | Entitlement history view                          |
| Customer overrides (grant/revoke, temporary, approval)                                                         | **W**  | `entitlement_overrides` with approval, start/expiry                                    | UI for temporary access by feature                |
| Industry management                                                                                            | **N**  | —                                                                                      | Whole capability                                  |
| Platform analytics (MRR, cohorts, LTV)                                                                         | P      | `platform_billing_analytics`, MRR reconciliation                                       | Feature adoption, industry distribution           |
| Platform audit (hash-chained)                                                                                  | **W**  | `platform_audit`, `platform_billing_audit`                                             | —                                                 |

## 4. Security gap assessment (current)

| ID     | Gap                                                                                                                                   | Severity                       | Plan                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------- |
| E-1    | Two entitlement evaluators: module writes (`platform_write_allowed`) ignore kill switch, grants, add-ons, trials, rollouts and expiry | **High** (product correctness) | Slice 3.1 in the roadmap: one evaluator     |
| SEC-04 | Leaked-password protection off                                                                                                        | Medium                         | Owner action in Supabase Auth               |
| SEC-05 | Definer-function search_path lint outstanding                                                                                         | Low                            | Lint pass                                   |
| SEC-09 | Payroll tables keep direct write grants (RLS blocks)                                                                                  | Low                            | Revoke + test                               |
| MFA-1  | Restrictive `mfa_aal2_required` policy absent on CRM/HR/Nonprofit/POS/Payroll/Real Estate/Gym tables (helpers still enforce)          | Low                            | Add with regression suite                   |
| NUM-1  | `next_journal_number` is MAX+1 (concurrent different journals can collide; no partial posting)                                        | Low                            | Per-company advisory lock in `post_journal` |
| OPS-1  | Production on Supabase Free: no backups/PITR, no staging                                                                              | **High** (operational)         | Owner decision (deferred during beta)       |

## 5. Database dependency map (core)

```
companies ─┬─ company_members ── role_permissions ─→ has_company_permission() ─→ platform_write_allowed()
           ├─ company_subscriptions ─→ plan_versions ─→ plan_version_limits ─┐
           ├─ entitlement_overrides (grant/revoke/addon/trial/kill_switch) ──┼─→ winning_entitlements() ─→ get_entitlements()
           ├─ feature_rollouts ──────────────────────────────────────────────┘        └─→ allowances, quotas, reporting, AI
           ├─ accounts ─→ journals ─→ journal_lines   (post_journal is the only writer)
           ├─ accounting_periods / lock policy ─→ assert_journal_date_unlocked()
           └─ module tables (sales_*, purchase_*, bank_*, gym_*, realestate_*, …) ─→ post_journal()
billing_features ─→ feature_dependencies, feature_rollouts, plan_version_limits, entitlement_overrides
```
