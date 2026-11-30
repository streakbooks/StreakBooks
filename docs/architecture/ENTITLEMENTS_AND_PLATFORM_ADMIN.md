# Entitlements and Platform Administration — target architecture

> Status: **proposed** (2026-11-30). Builds on what exists; Decision 001 (no second catalogue) and
> Decision 005 (rollouts gate only plan/default allows) remain in force.

## 1. What exists today

| Piece                                     | Role                                                                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `billing_features` (41)                   | Feature catalogue: key, category (`module`, `add_on`, `limit`), metering, default                                                                                                |
| `plan_versions` / `plan_version_limits`   | Versioned plan contents; published versions immutable                                                                                                                            |
| `entitlement_overrides`                   | Approved grants/revokes/add-ons/trials/kill switches by scope (global, plan, firm, business, user) with start/expiry                                                             |
| `feature_rollouts`                        | Append-only staged rollout (percentage, allowlist, region, killed)                                                                                                               |
| `winning_entitlements(company, user)`     | **Evaluator A** — full precedence, used by allowances, quotas, reporting, AI                                                                                                     |
| `platform_write_allowed(company, module)` | **Evaluator B** — used by every write permission and 117 write-guard triggers; reads tenant controls, maintenance, `platform_records`, `organisation_features`, plan limits only |

**Problem:** A and B can disagree. A kill switch, an expired trial, a temporary grant or an add-on changes A but not B, so a customer can be shown one answer and enforced another. No customer screen reads A at all.

## 2. Target: one evaluator, one key space

### 2.1 Feature keys

Every module in `src/lib/modules/registry.ts` maps to exactly one catalogue key in `billing_features` (category `module`). Fine-grained features (`add_on`, `limit`) depend on their module through `feature_dependencies`. The mapping is data (`billing_features.module_id`), not code branches.

### 2.2 Decision inputs and precedence (highest first)

| Rank | Source                                                                  | Effect                                      | Overridable by a grant?                  |
| ---- | ----------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------- |
| 1    | Global kill switch (`feature_rollouts.mode = 'killed'`)                 | deny                                        | No                                       |
| 2    | Tenant suspension / maintenance                                         | deny writes (reads stay)                    | No                                       |
| 3    | **Industry ineligibility** (new)                                        | deny                                        | No — change the industry package instead |
| 4    | Approved customer revoke                                                | deny                                        | —                                        |
| 5    | Approved customer grant / complimentary access (temporary or permanent) | allow                                       | —                                        |
| 6    | Purchased add-on (active, not expired)                                  | allow                                       | —                                        |
| 7    | Trial (status `trialing`, not expired)                                  | allow                                       | —                                        |
| 8    | Published plan version                                                  | allow / deny + limit                        | —                                        |
| 9    | Catalogue default                                                       | allow / deny                                | —                                        |
| post | Staged rollout (applies to plan/default allows only, Decision 005)      | may deny                                    | —                                        |
| post | Subscription status/expiry                                              | read-only access when lapsed                | —                                        |
| post | Usage limits                                                            | enforced at the write (allowance functions) | —                                        |

Expiry is evaluated at decision time (`now()`); nothing has to run for a temporary grant to lapse.

### 2.3 Enforcement points

1. **Database (authoritative):** `platform_write_allowed()` is rewritten to call the single evaluator for the module's feature key (keeping tenant controls and maintenance). Every write permission and write-guard trigger inherits it.
2. **Server functions:** existing `assertCompanyPermission` already goes through `has_company_permission()` → covered by (1).
3. **UI:** one server function `getEffectiveEntitlements(companyId)` + `useEntitlements()` drive navigation, page access and upgrade prompts. Hidden menus are convenience only.

### 2.4 Industries (new)

```
industries(code PK, name, description, status draft|active|retired, default_settings jsonb (typed schema), version)
industry_features(industry_code, feature_key, eligible boolean, default_enabled boolean, limit_value)
companies.industry_code → industries.code   (default 'general_business': every feature eligible)
industry_plan_recommendations(industry_code, plan_code, rank)
```

- Changes are versioned and audited through `private.platform_log`; only `features.manage` (owner) edits, with a reason.
- `general_business` makes every feature eligible, so introducing industries changes no current customer's access.
- Industry workflows (Gym, Real Estate, Education…) stay real modules; the industry package decides eligibility and defaults, never module code.

## 2.5 Owner decisions (2026-11-30)

- **No subscription → catalogue defaults.** When writes move to the single evaluator (slice 3.2), a company with no plan gets exactly the catalogue defaults; no special case. Measured impact on production: one company (`78250720…`) loses Projects writes (catalogue default off).
- **Company module switch-offs stay a customer preference.** `organisation_features` remains a separate gate applied after entitlements: a company may switch off a module it is entitled to, never switch on one it is not.
- Measured before slice 3.2 (read-only, production, after #142): 40 company × module write decisions, 38 identical between today's write check and the evaluator; the 2 differences are the two cases above.
- Slice 3.2 constraints: write guards also run for portal users (not company members), so the guard must call an internal evaluator without the membership check; guards run per row, so a single-feature evaluator with a proven-equivalence test is required for performance.

## 3. Platform Administration application

Its own navigation, same design system. Sections and the data they own:

| Section    | Owns                                                                                                                     | Exists         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- |
| Overview   | Health, approvals queue, key metrics from real tables                                                                    | ✅             |
| Features   | Catalogue, dependencies, rollouts, kill switch                                                                           | ✅ (#126)      |
| Industries | Industry definitions, packages, defaults, recommended plans                                                              | ✗ new          |
| Plans      | Versions, prices by country/currency, limits, visibility, trials                                                         | ✅ partial     |
| Add-ons    | Price, frequency, included features, compatibility, activation/expiry                                                    | ◐ (price only) |
| Promotions | Campaigns, codes, eligibility (plan, industry, country, customer), limits, expiry                                        | ◐              |
| Trials     | Defaults, per plan/industry/country, extensions, reminders                                                               | ◐              |
| Customers  | Customer 360, subscription, entitlements (effective + history), usage, overrides, extensions, complimentary access       | ◐              |
| Analytics  | Organisations, subscriptions, trials, MRR/ARR, churn, plan and industry distribution, feature adoption, payment failures | ◐              |
| Audit      | Hash-chained platform and billing audit                                                                                  | ✅             |

Every privileged action: permission check (`private.require_platform`), MFA (aal2), reason, rate limit, audit row; kill switches and sensitive grants stay approval-gated.

## 4. Commercial behaviour (acceptance examples)

| Admin action                                            | Expected effect                                                            | Verified by                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------- |
| Publish a plan version with Banking, Invoicing, Reports | Subscribed customers on that version get those features; DB writes allowed | evaluator suite               |
| Kill switch on a feature                                | Denied for everyone immediately, including grants                          | evaluator suite               |
| New industry with selected modules                      | Companies in it see and can use only eligible modules                      | evaluator + UI suite          |
| Temporary Inventory grant to one customer               | Allowed until `expires_at`, then denied without a job                      | evaluator suite (time travel) |
| Subscription lapses                                     | Read-only access; writes refused                                           | existing billing suites       |

Payment state remains webhook-driven (Razorpay India, Stripe international); a frontend redirect never activates a paid entitlement.
