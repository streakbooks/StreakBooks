# StreakBooks — Project Context

> Durable engineering context for StreakBooks. Update this file when significant architectural changes land.
>
> **Baseline date:** 2026-11-29
> **Sources:** read-only discovery via the GitHub, Supabase and Vercel integrations, plus a read of the `main` checkout at `682c86e`, on 2026-11-29.
> **No secrets, credentials, tokens or customer data are recorded here.**
>
> **Relationship to existing docs:** this file complements, and does not replace, `AGENTS.md` (agent rules), `docs/ARCHITECTURE.md` (3 Nov 2026 baseline at `ef53489`), `docs/ENV_AND_DEPLOYMENT.md`, `docs/billing/*` and `docs/decisions/*`. Where they disagree, the discrepancy is listed in §21.

## How to read this document

Every statement is tagged:

| Tag     | Meaning                                                          |
| ------- | ---------------------------------------------------------------- |
| **[V]** | Verified directly in GitHub, Supabase or Vercel during discovery |
| **[A]** | Assumption / inference from verified evidence — not confirmed    |
| **[?]** | Unresolved question — needs investigation or a decision          |

Sections marked _"Not yet inspected"_ had no discovery evidence and are left deliberately thin rather than guessed.

---

## 1. Product overview

- **[V]** StreakBooks is a multi-company cloud accounting SaaS (repository description: "multi-company cloud accounting (formerly LinkBooks)").
- **[V]** Repository: `streakbooks/StreakBooks`, default branch `main`.
- **[V]** Former product name **LinkBooks**; many existing docs under `docs/` still use the `LINKBOOKS_*` prefix.
- **[V]** Migration history shows modules beyond core accounting: sales/AR, purchases/AP, purchase orders, banking and reconciliation, tax (multi-country), reporting, budgets, fixed assets, payroll, expense management, HR, CRM, POS, projects, property management, real estate, nonprofit fund accounting, messaging, customer/supplier portals, advisors marketplace, practice/firm management, AI assistant, and a superadmin/platform control plane.
- **[A]** Target market positioning is comparable to Xero / QuickBooks / Zoho Books (from the project brief, not from repository evidence).

## 2. Technology stack and versions

Versions are taken from `package.json` on the PR #126 head (`ab45b90`). **[V]**

| Area                   | Package                                                                                      | Version          |
| ---------------------- | -------------------------------------------------------------------------------------------- | ---------------- |
| Framework (full-stack) | `@tanstack/react-start`                                                                      | 1.168.60         |
| Routing                | `@tanstack/react-router`                                                                     | 1.170.41         |
| Router build plugin    | `@tanstack/router-plugin`                                                                    | 1.168.42         |
| Data fetching          | `@tanstack/react-query`                                                                      | ^5.101.1         |
| UI                     | `react`, `react-dom`                                                                         | ^19.2.0          |
| Build tool             | `vite`                                                                                       | 8.3.5            |
| Build config           | `@lovable.dev/vite-tanstack-config`                                                          | 2.25.2           |
| Server runtime bundler | `nitro`                                                                                      | 3.0.260603-beta  |
| Language               | `typescript`                                                                                 | ^5.8.3           |
| Validation             | `zod`                                                                                        | 4.6.7            |
| Database client        | `@supabase/supabase-js`                                                                      | ^2.117.2         |
| Styling                | `tailwindcss`, `@tailwindcss/vite`                                                           | ^4.2.1           |
| Component primitives   | Radix UI (`@radix-ui/react-*`), `class-variance-authority`, `tailwind-merge`, `lucide-react` | various          |
| Forms                  | `react-hook-form` + `@hookform/resolvers`                                                    | ^7.71.2 / ^5.2.2 |
| Payments SDK           | `razorpay`                                                                                   | ^2.9.8           |
| Documents              | `pdf-lib`, `exceljs`                                                                         | 1.17.1 / 4.4.0   |
| Unit tests             | `vitest`                                                                                     | 5.0.5            |
| Browser tests          | `@playwright/test`, `@axe-core/playwright`                                                   | ^1.64.1 / 4.14.0 |
| Lint / format          | `eslint` 9, `typescript-eslint`, `prettier` 3                                                | —                |

- **[V]** This is **not Next.js**. The application is TanStack Start (server functions via `useServerFn` / `@tanstack/react-start`) on Vite.
- **[V]** Package scripts use `npm`; `package-lock.json` is present. `bun.lock` and `bunfig.toml` are also present.
- **[V]** CI uses Node 24 (`actions/setup-node`, `node-version: "24"`); `README.md` and `docs/ARCHITECTURE.md` still state Node 22 for local development.
- **[V]** Database: Supabase-hosted PostgreSQL **17** (`17.12.0.000`, GA channel), region `ap-southeast-2`.
- **[V]** No Stripe SDK dependency: Stripe is called over its REST API with `fetch` (`src/lib/billing/providers/stripe.server.ts`, `src/lib/billing/subscription-actions.functions.ts`, `src/lib/portals/portal-payments.server.ts`).
- **[?]** Both `bun.lock` and `package-lock.json` exist — which lockfile is authoritative? CI uses `npm ci`.

## 3. Repository structure

Top level **[V]**:

```
.cursor/            .github/workflows/quality.yml
docs/               e2e/            public/         scripts/
src/                supabase/       tests/
AGENTS.md           NEW_SESSION_PROMPT.md           README.md       roadmap.md
package.json        package-lock.json               bun.lock        bunfig.toml
vite.config.ts      vitest.config.ts                tsconfig.json   eslint.config.js
components.json     vercel.json     .env.example
playwright.*.config.ts   (≈19 per-suite Playwright configs)
```

Known source paths **[V]** (from PR #126):

- `src/routes/_authenticated/…` — TanStack file-based routes; `_authenticated` is a layout route segment.
- `src/routes/_authenticated/platform.index.tsx` — platform (superadmin) home, section switcher.
- `src/components/platform/*` — platform admin UI (`PlatformOverview`, `PlatformResource`, `PlatformHealth`, `PlatformApprovals`, …).
- `src/components/ui/*` — shadcn-style primitives (`button`, `input`, …); `components.json` present.
- `src/lib/platform/feature-registry` — exports `FEATURE_REGISTRY`, `FEATURE_DEPENDENCIES`.
- `src/lib/platform/entitlements` — exports `dependencyIssues`.
- `src/lib/platform/platform.functions` — exports `getPlatformContext` (server function).
- `src/lib/platform/catalog` — exports `visibleSections`.
- `src/lib/billing/…` — billing code, including `api/v1/router.test.ts`, Stripe test-clock and Razorpay plan-change integration tests (referenced by scripts).
- `src/lib/billing/providers/{stripe,razorpay,price-mapping}.server.ts` — provider adapters (server-only).
- `src/server.ts` — custom server entry; references webhook handling.
- `src/integrations/supabase/` — `client.ts` (browser), `client.server.ts` (**service role; server-only**), `auth-middleware.ts` (`requireSupabaseAuth`), `cron-auth.ts`, generated `types.ts`.
- `src/screens/` — reusable route screens; TSX route files export only `Route` (enforced by `check:ui` / `check:bundle`, per `AGENTS.md`).
- `src/lib/modules/registry.ts` — module registry; new modules must also be registered in `MODULE_SETTINGS_COVERAGE` (`src/lib/settings/capability-registry.ts`).
- `supabase/migrations/*.sql` — version-controlled migrations.
- `scripts/*.mjs` — repository, migration, UI-contract, module and Postgres test harnesses.

Existing documentation **[V]**: `docs/` holds ~150 files, including `ARCHITECTURE.md`, `ARCHITECTURE_MVP.md`, `ENV_AND_DEPLOYMENT.md`, `VERCEL.md`, `SECURITY_CHECKLIST.md`, `SUPERADMIN-HANDOFF.md`, `decisions.md`, and `docs/billing/`, `docs/superadmin/`, `docs/decisions/`.

- **[V]** Read for this baseline: `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/ENV_AND_DEPLOYMENT.md`, `docs/VERCEL.md`, `docs/engineering/FINAL-REPORT-STANDARD.md`, `docs/decisions/001`, `005`, `006`. Not yet read in full: the rest of `docs/decisions/`, `docs/billing/*` (27 numbered documents, incl. `19-hybrid-provider-architecture.md`, `23-staging-env-checklist.md`, `26-subscription-entitlement-admin.md`), `docs/superadmin/*`, `docs/engineering/NEW-MODULE-DEFINITION-OF-DONE.md`.

## 4. Application architecture

- **[V]** Single full-stack TanStack Start application: React client + server functions in one codebase, built by Vite.
- **[V]** Server functions are invoked from components via `useServerFn(...)` (e.g. `getPlatformContext`) with TanStack Query for caching.
- **[V]** Most business logic lives in PostgreSQL as `SECURITY DEFINER` RPCs (hundreds of migrations define domain RPCs: posting, voids, reconciliation, billing actions, approvals).
- **[V]** Server functions use `createServerFn(...).middleware([requireSupabaseAuth])` (e.g. `src/lib/platform/platform.functions.ts`), giving a user-scoped Supabase client so RLS and definer-function checks apply to the caller.
- **[V]** `AGENTS.md`: the `_authenticated` route gate is **UX only**; data access is enforced by `requireSupabaseAuth` server functions plus RLS.
- **[A]** The dominant pattern is "thin server function → Supabase RPC → database-enforced rules"; not audited across all `*.functions.ts` files.

## 5. Frontend architecture

- **[V]** File-based routing under `src/routes`, with an `_authenticated` layout boundary.
- **[V]** UI built from shadcn-style components over Radix, Tailwind v4, `lucide-react` icons.
- **[V]** Repository enforces UI conventions via scripts: `check:ui` (UI contracts), `check:modules` (module permissions, module contracts, workspace adoption, **empty-state honesty**, **error-state retry**), `check:navigation`, `check:lookups`, `check:bundle` (client bundle).
- **[A]** New screens are expected to pass those contract checks (loading / empty / error-with-retry states).

## 6. Backend / server function architecture

- **[V]** TanStack Start server functions (`@tanstack/react-start`), built with Nitro.
- **[V]** Platform context is resolved server-side (`getPlatformContext` returns `userId` and `permissions`, e.g. `features.manage`).
- **[V]** Service-role client lives in `src/integrations/supabase/client.server.ts`; `docs/ENV_AND_DEPLOYMENT.md` forbids importing it from client or shared modules, and `check:bundle` guards the client bundle.
- **[V]** `vercel.json` defines one cron: `GET /api/billing/webhook-retry` daily at 04:00 UTC.
- **[?]** Webhook signature verification (Stripe / Razorpay) — handlers are referenced from `src/server.ts` and `src/lib/billing/providers/*.server.ts`; verification logic not reviewed.

## 7. Database architecture

- **[V]** Supabase project `qugoaaizclvkzesptovm` ("StreakBooks"), status `ACTIVE_HEALTHY`, created 2026-11-24.
- **[V]** Supabase branching: only the default `main` branch exists (linked to git `main`). **No staging branch or separate staging project was found.**
- **[V]** ~400 migrations applied remotely, latest `20261128280000_real_estate_ledger_tie`; `main` has 411 files in `supabase/migrations/` with the same latest file.
- **[V]** Decision 006: hosted history diverges from the local folder, so a blind `supabase db push` is unsafe. Hosted migrations need a confirmed restore point, additive change, written rollback SQL and post-apply verification. `AGENTS.md` adds: backup evidence specific to `qugoaaizclvkzesptovm`.
- **[V]** Two applied migrations have no recorded name (`20261125103000`, `20261126043433`); four early ones are named by UUID.
- **[V]** Schemas in use include `public` (tables + exposed RPCs) and `private` (helpers such as `require_platform`, `platform_can`, `platform_log`, `platform_rate_limit`, audit hash functions, `mfa_requirement_met`).
- **[V]** Privileged functions are `SECURITY DEFINER` with pinned `search_path` (migrations `function_search_path`, `pin_helper_function_search_paths`); anon `EXECUTE` on definer functions was revoked (`definer_anon_execute`, `revoke_anon_definer_execute`).
- **[V]** Audit tables are **hash-chained and immutable**:
  - `public.platform_audit` — `BEFORE INSERT` trigger `private.platform_audit_hash()`, `BEFORE UPDATE/DELETE/TRUNCATE` trigger `private.immutable_platform_audit()`.
  - `public.platform_billing_audit` — `private.billing_audit_hash()` + the same immutability trigger; chain verifier `public.platform_verify_billing_audit_chain()`.
- **[V]** Concurrency control in billing actions uses `pg_advisory_xact_lock(...)` and `private.platform_rate_limit()`.

### Platform / billing tables inspected **[V]**

| Table                    | Key columns / constraints                                                                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `billing_features`       | PK `key`; `label`, `description`, `category`, `module`, `metering`, `cost_tag`, `catalogue_status`, `default_enabled`, `version_no`, `availability ∈ {available, coming_soon}`                                                                                             |
| `billing_plans`          | PK `code`; `monthly_gbp/usd/inr`, `users_included`, `invoices_per_month`, `bills_per_month`, `multi_currency`, `plan_rank`, `trial_enabled`, `trial_days`, `pricing_source`, `is_public`, `is_active`                                                                      |
| `plan_versions`          | PK `id`; FK `plan_code → billing_plans`; UNIQUE `(plan_code, version_no)`; `status ∈ {draft, review, published, archived}`; `visibility ∈ {draft, live, hidden}`; `price_book`, `published_at`, `effective_from`, `created_by`, `reason`                                   |
| `plan_version_limits`    | PK `(version_id, feature_key)`; FK `version_id → plan_versions ON DELETE CASCADE`; FK `feature_key → billing_features`; `enabled`, `limit_value bigint NULL`                                                                                                               |
| `feature_rollouts`       | PK `id`; FK `feature_key → billing_features`; `mode ∈ {immediate, scheduled, percentage, allowlist, internal, trial, region, killed}`; `percent 0–100`; `allowlist uuid[]`; `target_region`; `starts_at`/`ends_at`; `reason` (≥3 chars, CHECK); `created_by`, `created_at` |
| `platform_audit`         | `id bigint`; `actor_user_id`, `action`, `entity_type`, `entity_id`, `before_state`, `after_state`, `reason` (NOT NULL), `session_id`, `request_ip`, `prev_hash`, `row_hash`                                                                                                |
| `platform_billing_audit` | `id uuid`; `seq`; `actor_user_id`, `action`, `entity_type` (NOT NULL), `entity_id`, `before_state`/`after_state` (NOT NULL), `reason`, `billing_account_id`, `prev_hash`, `row_hash`. **No `plan_code` column.**                                                           |

- **[?]** Remaining schema (accounting ledger, tenancy tables, subscriptions, storage buckets) was **not inspected** in this baseline.

## 8. Multi-tenancy model

- **[V]** Entitlement RPCs are keyed by company: `get_entitlements(_company_id)`, `winning_entitlements(_company_id, _user_id)`.
- **[V]** Rollout bucketing is keyed by organisation: `rollout_bucket(_organisation, _feature)`; `rollout_decision(...)` takes both `_organisation` and `_company_id`.
- **[V]** `docs/ARCHITECTURE.md` lists tenant/access tables `companies`, `company_members`, `role_permissions`, `firms`, `firm_client_links`.
- **[A]** Tenancy is organisation → company(ies), with company as the primary data-isolation key. Not verified against the live schema.
- **[?]** The RLS helper used for company isolation, and the organisation ↔ company relationship.
- **[V]** `AGENTS.md`: `is_demo` may gate only reset, destructive-action guards, billing, external integrations, demo indicators and onboarding — never posting, validation or reporting.

## 9. Authentication and authorization

- **[V]** Supabase Auth (`auth.uid()` used throughout RPCs).
- **[V]** **MFA (AAL2) enforcement in RLS**: platform/billing tables carry an `mfa_aal2_required` policy for role `authenticated` using `private.mfa_requirement_met()` on both `USING` and `WITH CHECK` (migrations `mfa_aal2_rls_enforcement`, `mfa_policies_refresh`, `mfa_policies_superadmin_tables`).
- **[V]** Platform (staff) RBAC:
  - `public.platform_role()` returns the staff role (observed values: `platform_owner`, `platform_finance`).
  - `private.platform_can(permission)` / `private.require_platform(permission)` — raises `42501` "Platform permission … and an active MFA session are required".
  - `private.require_platform_action(resource, action)` — finer-grained action check.
  - Permissions observed in code/SQL: `features.view`, `features.manage`, `billing.manage`.
- **[V]** Billing price actions require `platform_owner` or `platform_finance`; publish/rollback require `platform_owner`; price-book publishes require a **different** owner than the drafter (four-eyes).
- **[V]** Superadmin control-plane features exist: break-glass, scoped company navigation, staff account controls, firm-client authorization, supervised support workflow.
- **[?]** Tenant-side roles/permissions model (company members) not inspected.

## 10. RLS strategy

- **[V]** RLS is enabled on the inspected platform tables, with:
  - a blanket `mfa_aal2_required` policy (ALL) on each, and
  - read policies where clients may read directly:
    - `billing_features_select` — any authenticated user.
    - `plan_limits_select` — any authenticated user.
    - `plan_versions_select` — `published AND live`, or any platform staff (`platform_role() IS NOT NULL`).
    - `platform_audit_select` on `platform_billing_audit` — platform staff only.
- **[V]** `feature_rollouts` and `platform_audit` have **no SELECT policy** beyond the MFA policy → not directly readable by clients; access must go through definer RPCs.
- **[V]** No INSERT/UPDATE/DELETE policies were found on these tables → **all writes go through `SECURITY DEFINER` RPCs**.
- **[A]** The `mfa_aal2_required` policies are `RESTRICTIVE` (otherwise they would grant access on their own). Not confirmed — `pg_policies.permissive` was not queried.

## 11. Billing and subscription architecture

- **[V]** Billing is database-centric, built across migrations `subscriptions`, `billing_platform`, `billing_reference_data`, `billing_audit_chain`, `billing_accounts`, `billing_plans_catalogue`, `billing_pricing_engine`, `billing_legal_documents`, `billing_subscription_lifecycle`, `billing_payment_pipeline`, `billing_invoicing_and_tax`, `billing_coupons`, `billing_partners`, `billing_api_v1`, `billing_analytics`, `billing_plan_change_v2`, `billing_production_readiness`, `billing_upi_subscription_migration` (+ follow-ups), `billing_subscription_access_admin`, `billing_trial_lifecycle`.
- **[V]** Plan pricing is **versioned**:
  - `private.platform_price_action(_action, _payload, _reason)` handles `draft`, `publish`, `rollback`.
  - Drafting creates a new `plan_versions` row (`review` when a finance user drafts and `billing_settings.require_owner_approval` is on, else `draft`), copies prices and limits forward.
  - Publishing archives the current published version and publishes the target; existing subscribers are grandfathered (`grandfathered: true` in result).
  - Price floors per currency (USD, GBP, AUD, NZD, INR) are enforced in SQL.
  - Plans with `pricing_source = 'price_book'` are priced by country (`platform_draft_country_prices`).
- **[V]** Supporting objects observed: `plan_prices` (country-aware, FX-aware), `billing_settings`, MRR movement/reconciliation, proration store, provider fees, provider reconciliation, lifetime value, usage drafts.
- **[V]** Hybrid provider model per the brief and package scripts: **Razorpay** (India, incl. UPI subscription migration) and **Stripe** (test-clock integration tests).
- **[A]** Webhooks are authoritative for entitlement changes (brief + `webhook_deliveries`/`webhook_delivery_record` migrations); webhook verification code not inspected.
- **[?]** Live vs test key configuration status per environment — not inspected.

## 12. Entitlement and feature management

- **[V]** Decision 001: **extend** the existing billing tables; no second catalogue. `get_entitlements` keeps its JSON keys (`access`, `planCode`, `versionId`, `limits`, `features`, `usage`, plus `decisions`). The TypeScript resolver `src/lib/platform/entitlements.ts` is the unit-tested specification; `public.winning_entitlements` is the database enforcement copy. `organisation_features` is the settings-centre toggle layer, not a commercial catalogue.
- **[V]** Decision 005: an active rollout may deny only a plan or catalogue-default allow; grants, add-ons, trials, revokes, suspension and kill switches keep their rank; an ended rollout stops gating; internal mode uses the allowlist; `is_demo` is not read.
- **[V]** Single source feature catalogue in code: `FEATURE_REGISTRY` and `FEATURE_DEPENDENCIES` (`src/lib/platform/feature-registry`), mirrored in DB `billing_features`.
- **[A]** `billing_features` rows are seeded by migrations (e.g. `20261030140000_billing_platform.sql`, `20261102130000_rollout_enforcement.sql`, `*_payroll_catalogue_entitlements.sql`). Whether a test asserts parity with `FEATURE_REGISTRY` is unverified.
- **[V]** Plan inclusion and limits: `plan_version_limits` per plan version.
- **[V]** Entitlement resolution: `get_entitlements(_company_id)`, `winning_entitlements(_company_id, _user_id)` (only function found that reads `feature_rollouts`).
- **[V]** Overrides:
  - `platform_set_entitlement(_feature, _scope, _scope_id, _plan_code, _source, _effect, _starts, _expires, _reason, _notes)`.
  - `platform_set_entitlement_limit(_feature, _company_id, _limit_value, _expires, _reason, _notes)`.
- **[V]** Plan limit drafting: `platform_draft_plan_limits(_plan_code, _changes jsonb, _reason)` — forks a new version from the published one, copies prices and limits, applies ≤100 validated changes, logs via `private.platform_log('plan.limits_drafted', …)`.
- **Feature administration (PR #126, migration `20261130100000_billing_platform_feature_admin.sql`)** — all `SECURITY DEFINER`, `search_path ''`, audited through `private.platform_log` with before/after state and a required reason:
  - `private.apply_plan_limit_changes(_version_id, _changes)` — the single validation/write path for plan-feature changes (known feature, no duplicates, boolean `enabled`, whole non-negative limit, no numeric limit on on/off features, dependency check). Used by both write RPCs below.
  - `private.plan_dependency_issues(_version_id, _keys)` — `requires`/`conflicts` from `public.feature_dependencies`, limited to dependencies touching the changed features; missing limits rows fall back to the catalogue default (as `winning_entitlements` does).
  - `platform_draft_plan_limits` — same signature and result; now also owner/finance-only, rate limited, serialised with price actions (`pg_advisory_xact_lock(47329212)`) and dependency validated.
  - `platform_update_plan_version_limits(_version_id, _changes, _reason)` — edits a `draft`/`review` version in place; **only its creator** may edit it, so the four-eyes "another owner publishes what you drafted" rule cannot be bypassed. Published/archived → `55000`.
  - `platform_plan_feature_matrix(_plan_code)` — `billing.view`; plans, versions, limits, catalogue, dependencies, recent audit; `editable` computed server-side.
  - `platform_set_feature_rollout(…, _expected_current, _reason)` — `features.manage` (owner-only); append-only insert; per-feature advisory lock plus optimistic expected-current id (`40001` on a stale edit, proven with two concurrent sessions); refuses `killed`.
  - `platform_list_feature_rollouts(_feature_key)` — `features.view`; current rollout (newest non-killed row), kill-switch state (killed rows or approved `kill_switch` overrides), history and audit.
- **[V]** Rollout model: rows are append-only; the newest row per feature gates plan/default allows (`winning_entitlements`). Kill switches rank above rollouts and are requested only through `platform_set_entitlement(source => 'kill_switch')` → `approval_requests` → `platform_decide_approval` (second person).
- **[V]** UI: Platform → Feature management has Catalogue, Plan features and Rollouts tabs (`src/components/platform/PlatformFeatureCatalogue.tsx`, `PlatformPlanFeatures.tsx`, `PlatformFeatureRollouts.tsx`); server functions in `src/lib/platform/feature-admin.functions.ts`; schemas and helpers in `src/lib/platform/feature-admin.ts`. Editors are lazy-loaded.
- **[V]** Rollouts: `rollout_bucket`, `rollout_decision` (pure, non-definer) evaluate mode, percent, allowlist, region, trial, schedule.
- **[V]** Approvals: `platform_list_approvals()`, `platform_decide_approval(_id, _decision, _reason)`, plus specialised approvers for commission rules, legal documents, tax rules.
- **[V]** Before PR #126 nothing wrote `feature_rollouts` (none on the hosted project: 0 rows on 2026-11-30). `killed` rows are read by `winning_entitlements` but no RPC writes them; kill switches are entitlement overrides via approvals.

## 13. Payment integrations

- **[V]** Razorpay SDK `razorpay ^2.9.8`; scripts `verify:razorpay`, `setup:razorpay:plans`, `test:billing:sandbox:razorpay`.
- **[V]** Stripe sandbox test: `test:billing:sandbox:stripe` (`STRIPE_TEST_CLOCKS=full`).
- **[V]** Hybrid / live E2E configs exist: `playwright.billing-hybrid.config.ts`, `playwright.billing-live.config.ts`.
- **[V]** Advisors marketplace has a Razorpay public checkout (`20261125164222_advisors_razorpay_public_checkout`).
- **Rule:** never run `test:billing:live` or any live-key flow without explicit authorization.

## 14. Deployment architecture

Three build targets currently build from the repository **[V]** (from PR #126 bot comments and check runs):

| Target                    | Project                                             | Team / account                       | Status on PR #126 head |
| ------------------------- | --------------------------------------------------- | ------------------------------------ | ---------------------- |
| Vercel                    | `streak-books` (`prj_cKVnkkEV3dkcPvXzBK7JbpQPu3ll`) | `streak-books`                       | Preview **Ready**      |
| Vercel                    | `streakbooks` (`prj_j6safib8dr09l0z0wAG1eHNlrPK8`)  | `paxaris`                            | Preview **Ready**      |
| Cloudflare Workers Builds | `streakbooks`                                       | Cloudflare account (ID not recorded) | Build **Failed**       |

- **[V]** `vercel.json` exists at repository root (contents not read).
- **[V]** A Supabase GitHub integration posts a "Supabase Preview" check; it was **skipped** on PR #126.
- **[V]** `README.md` names the production app as **https://streakbooks.com/** and the build as "Nitro/Vercel".
- **[V]** `docs/VERCEL.md` (legacy, "friend testing") documents `https://streakbooks-navy.vercel.app`, deployed by `vercel --prod` from a `paxaris-repos` checkout.
- **[V]** The Vercel integration (now authorized for team `streak-books`) lists one project in that team: `streak-books` (`prj_cKVnkkEV3dkcPvXzBK7JbpQPu3ll`).
- **[V]** `docs/ENV_AND_DEPLOYMENT.md` prescribes separate Supabase projects for dev, staging (Preview) and production. That separation **does not exist today**: Preview and production both point at `qugoaaizclvkzesptovm` ([A] — inferred from the single project and no branches).
- **[V]** Vercel `streak-books` serves **`app.streakbooks.com`** (and `streak-books.vercel.app`) and **auto-deploys every push to `main` to production** (#128 → `378afe3` and #127 → `1c2d46f` both went to production as READY on 2026-11-30). **Merging to `main` is a production release.**
- **[A]** The Supabase GitHub integration likely **applies migrations to the hosted project on every push to `main`**: its "Supabase Preview" check succeeds on `main` commits (linking to the production project) and is skipped on PRs, and the hosted migration history matches `main`'s files one-for-one by name. Confirm in Supabase → Project settings → Integrations → GitHub ("Deploy to production"). If enabled, merging a PR with a migration migrates production.
- **[?]** The apex `streakbooks.com` (marketing site?) and the `paxaris/streakbooks` project's role — `paxaris` team not authorized for the integration.
- **[?]** Three parallel build targets remain a risk (drift, duplicated env vars). Needs an owner decision on retiring `paxaris/streakbooks` and Cloudflare.
- **[?]** Production environment variable names were not inspected.
- **[?]** Cause of the Cloudflare Workers build failure — logs not accessible via the available integrations.

## 15. CI/CD process

Single workflow `.github/workflows/quality.yml` ("StreakBooks static and isolated quality gates"), triggers: `pull_request` → `main`, `push` → `main`, `workflow_dispatch`. Permissions `contents: read`. Actions pinned by SHA. **[V]**

| Job                 | Steps                                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`          | `npm ci` → `check:repository` → `check:migrations` → `typecheck` → `lint --max-warnings=0` → `npm test` (vitest) → `check:modules` → section-18 gate tests → `check:ui` → UI route source tests → `check:navigation` → `check:lookups` → `build` → `check:bundle` |
| `postgres` (matrix) | `test:firm-access`, `test:workflows`, `test:tax:master`, `test:platform`, `test:banking`, `test:pos`, `test:nonprofit`, `test:billing` (`:postgres`; billing added by PR #126)                                                                                    |
| `browser-fixtures`  | Playwright Chromium: `test:ui`, `test:banking:ui`                                                                                                                                                                                                                 |

- **[V]** `check:bundle` budget is 1,050,000 raw bytes; `main` measured 1,049,782 and PR #126 1,049,940 — about 60 bytes of headroom. Any new Zod class or eager import in the bootstrap graph breaks it (PR #126 hit this with `z.lazy`).
- **[V]** The workflow itself states it certifies **static and isolated tests only**; authenticated staging, full-schema upgrade, production approval and deployment are separate release gates.
- **[V]** Not in CI: `test:realestate:postgres`, `test:documents:postgres`, `test:purchase-orders:postgres`, billing E2E, `test:platform` (Playwright), Prettier check (`format` writes; no `--check` step).
- **[V]** No automated migration deployment workflow was found in `.github/workflows`.
- **[V]** Decision 006: merge to `main` only via PR after required CI and the full suite pass (prompted by a direct push to `main` when branch protection was off).
- **[V]** `AGENTS.md` standing exception (Operations, 2026-11-18): when CI jobs never start solely due to org billing/spending limits, merge after local gates pass with admin authorization. Real test/lint failures must not be skipped.
- **[V]** `AGENTS.md`: every task ends with the report in `docs/engineering/FINAL-REPORT-STANDARD.md` (verification table, actual PR/commit/CI links, Windows PowerShell review steps for `D:\StreakBooks`, manual checklist, limitations).
- **[V]** `main` has **no branch protection and no required status checks** (GitHub API, 2026-11-30). Decision 006's PR-only rule is enforced by convention only.
- **[?]** Mechanism used to apply migrations to the hosted project (CLI, dashboard or MCP).

## 16. Testing strategy

- **[V]** Unit/integration: Vitest (`npm test`), including accounting invariant tests and the billing API v1 router (with OpenAPI snapshot).
- **[V]** PostgreSQL tests: `scripts/test-*-postgres.mjs` harnesses (one per domain).
- **[V]** Browser: Playwright with ~19 suite-specific configs, `@axe-core/playwright` for accessibility.
- **[V]** Static architecture gates: repository hygiene, migration identities/history, lookups, navigation, UI contracts, module contracts, client bundle.
- **[V]** Billing sandbox suites for Stripe (test clocks) and Razorpay exist but are opt-in.

## 17. Security principles

Verified practices in the codebase **[V]**:

- Writes to privileged tables only via `SECURITY DEFINER` RPCs with pinned `search_path`.
- `REVOKE ... FROM PUBLIC, anon` on privileged RPCs; `GRANT EXECUTE ... TO authenticated`, authorization re-checked inside.
- MFA (AAL2) required by RLS on platform tables.
- Hash-chained, append-only audit logs with a chain verifier.
- Mandatory reason (≥3 chars) on privileged changes.
- Four-eyes on price-book publishing; owner approval gate for finance drafts.
- Advisory locks and rate limiting on billing mutations.

Working rules for contributors (from the project brief):

- Never activate paid entitlements from a frontend redirect; webhooks are authoritative.
- Never migrate subscriptions between Stripe and Razorpay silently.
- Never enable live payment keys or run real payments without explicit authorization.
- Production changes (migrations, env vars, deployments) require explicit owner approval.

## 18. Known technical debt and risks

| #   | Item                                                                                                                                                    | Evidence                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1   | No staging database; only a single Supabase project/branch                                                                                              | **[V]** `list_branches`                       |
| 2   | Three parallel deployment targets (2× Vercel across two teams, 1× Cloudflare)                                                                           | **[V]** PR #126 checks                        |
| 3   | Cloudflare Workers build failing on every commit, including `main`                                                                                      | **[V]** check runs on `682c86e`, #127, #128   |
| 4   | Migrations with missing / UUID names in remote history                                                                                                  | **[V]** `list_migrations`                     |
| 5   | Dual lockfiles (`bun.lock` + `package-lock.json`)                                                                                                       | **[V]** repo root                             |
| 6   | Beta server runtime dependency (`nitro 3.0.260603-beta`)                                                                                                | **[V]** `package.json`                        |
| 7   | Billing E2E not in CI (billing Postgres suite added to CI by PR #126)                                                                                   | **[V]** `quality.yml`                         |
| 8   | No Prettier check in CI                                                                                                                                 | **[V]** `quality.yml`                         |
| 9   | Large volume of historical status docs under `docs/` with LinkBooks naming; overlap with this file                                                      | **[V]** `docs/` listing                       |
| 10  | Client bootstrap bundle ~60 bytes under its budget                                                                                                      | **[V]** `check:bundle`                        |
| 11  | Clock-dependent unit tests: the test-suite scan found 7 test files reading `new Date()`/`Date.now()`; one failed on `main` 2026-11-29 (fixed in #128)   | **[V]**                                       |
| 12  | `main` has no branch protection or required checks, yet every push to `main` deploys to production                                                      | **[V]** GitHub API, Vercel deployments        |
| 13  | Billing fixture's `private.platform_can` grants owner and finance every permission; suites needing the real map must override it (as `billing-11` does) | **[V]** `tests/fixtures/billing/baseline.sql` |

## 19. Active development work

Open PRs at baseline **[V]**:

| PR   | Title                                                          | Branch                                            | State |
| ---- | -------------------------------------------------------------- | ------------------------------------------------- | ----- |
| #126 | Build dedicated Platform Feature Catalogue experience          | `feat/platform-feature-catalogue-plan-experience` | Draft |
| #124 | Education management foundations (draft)                       | `codex/education-management-continuation`         | Draft |
| #123 | Fix Supabase browser environment loading                       | `fix/supabase-env-loading`                        | Open  |
| #115 | Record real estate phases, structures, levels, and list prices | `feature/real-estate-hierarchy`                   | Open  |
| #113 | Add Gym and Fitness on the existing ledger                     | `feature/gym-fitness-management`                  | Open  |

- **[?]** Status of CI on #113, #115, #123, #124 was not inspected.
- **[V]** Remote DB already contains `real_estate_*` and `nonprofit_*` migrations; **[?]** whether all of PR #115's migrations are on `main` vs only applied remotely.

### PR #126 — status after rework (2026-11-30)

**Branch:** `feat/platform-feature-catalogue-plan-experience` · `main` merged in (with #127, #128). **Not merged.**

**Delivered [V]**

- Migration `20261130100000_billing_platform_feature_admin.sql` replaces the never-applied `20261129180000_platform_feature_admin.sql` and fixes all seven defects found in discovery (non-existent `plan_code` audit column, duplicate plan-feature RPC, missing owner/finance + rate-limit + lock conventions, direct audit writes, no server-side dependency validation, no rollout read path, `search_path = public`). See §12.
- Server functions, Zod schemas, plan-feature editor, rollout administration and change history UI (§12).
- Tests: `tests/integration/billing-11-feature-admin.sql` (75 checks, production permission map, includes kill-switch separation and grants); `src/lib/platform/feature-admin.test.ts` (17 unit tests); `e2e/ui/feature-admin.spec.ts` (12 browser fixtures incl. 375/1280px and axe). Billing Postgres suite added to CI.

**CI on `5cc22a4` [V]:** `validate` ✅ (typecheck, lint, 687 vitest files, build, bundle 1,049,940 B), 8 Postgres jobs ✅ (billing: 561 checks), browser fixtures ✅ (110 + 7), both Vercel previews ✅. Cloudflare Workers ❌ (also fails on `main`).

**Not done / blockers [V]**

- Migration **not applied** to the hosted project. Merging deploys production code and, very likely, the migration itself (Supabase GitHub integration, §14). Release order: confirm a restore point → validate on staging → merge (or, if auto-deploy is off: apply, verify, then merge).
- No staging database for authenticated smoke tests (owner/finance sessions with MFA against real RLS).

## 20. Important architectural decisions

Observed from code and schema **[V]**:

1. **Business rules in PostgreSQL.** Domain operations are definer RPCs; the app layer is thin.
2. **Versioned, immutable published plans.** Changes create new `plan_versions`; publishing archives the previous version; subscribers are grandfathered.
3. **Append-only, hash-chained audit** for platform and billing actions.
4. **MFA enforced at the RLS layer**, not just in the UI.
5. **Approval gating** for sensitive platform changes (finance drafts → review; four-eyes price-book publish; kill switches via approval workflow).
6. **Code-first feature registry** (`FEATURE_REGISTRY`) with stable feature keys, mirrored in `billing_features`.

7. **Extend, don't fork, billing** — Decision 001 (`docs/decisions/001-extend-existing-billing.md`).
8. **Rollouts gate only plan/default allows** — Decision 005 (`docs/decisions/005-rollout-windows.md`).
9. **PR-only merges; guarded hosted migrations** — Decision 006 (`docs/decisions/006-main-and-migrations.md`).

Other records (002–004, 007–012, `docs/decisions.md`) are not yet summarised here.

## 21. Discrepancies with existing documentation

| Topic                  | Existing doc says                                                    | Verified now                                                       |
| ---------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| CI Node version        | `docs/ARCHITECTURE.md`, `README.md`: Node 22                         | `quality.yml`: Node 24                                             |
| CI lint scope          | `docs/ARCHITECTURE.md`: changed-file ESLint                          | `quality.yml`: full `eslint . --max-warnings=0`                    |
| CI staging job         | `docs/ARCHITECTURE.md`: conditional authenticated staging job        | No such job in `quality.yml`; it states staging is a separate gate |
| Environment separation | `docs/ENV_AND_DEPLOYMENT.md`: separate dev / staging / prod projects | Single Supabase project, no branches                               |
| Production URL         | `docs/VERCEL.md`: `streakbooks-navy.vercel.app`                      | `README.md`: `streakbooks.com`                                     |
| Migration counts       | `docs/ARCHITECTURE.md`: 186 files / 212 records (3 Nov)              | 411 files / ~400 records (29 Nov)                                  |

---

## Unresolved questions (consolidated)

1. Should `paxaris/streakbooks` and the Cloudflare Workers build be retired, given `app.streakbooks.com` is served by Vercel `streak-books`? What serves the apex `streakbooks.com`?
2. Where should staging live: a Supabase branch on `qugoaaizclvkzesptovm`, or a separate project (as `docs/ENV_AND_DEPLOYMENT.md` prescribes)?
3. How are migrations applied to the hosted project today (CLI, dashboard or MCP), and who signs off the restore point?
4. Is there a parity test between `FEATURE_REGISTRY` and `billing_features`?
5. Should `main` get branch protection with the `quality.yml` jobs required, now that every merge deploys production?
6. Where is webhook signature verification implemented and tested?
7. Which lockfile is authoritative (npm vs bun)?
8. Why does the Cloudflare Workers build fail on every commit, including `main`? Is it still a live target?
9. Are the `mfa_aal2_required` policies restrictive?
10. Should `docs/ARCHITECTURE.md`, `docs/VERCEL.md` and `README.md` be updated for the §21 discrepancies?

## Maintenance

- Update this file in the same PR as any significant architectural change.
- Keep the **[V]/[A]/[?]** tags accurate; promote items to **[V]** only with evidence.
- Never add secrets, keys, tokens, environment values or customer data.
