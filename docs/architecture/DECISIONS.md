# StreakBooks — Architecture decisions (index)

Decision records live in [`docs/decisions/`](../decisions/) (numbered ADRs) and [`docs/decisions.md`](../decisions.md) (practice/firm decisions). This file is the index; add a row when a record is added.

| ID  | Decision                                                                                 | Record                                                                                |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 001 | Extend the existing billing platform; one plan/entitlement catalogue                     | [001](../decisions/001-extend-existing-billing.md)                                    |
| 002 | Commodity operations tools                                                               | [002](../decisions/002-commodity-operations-tools.md)                                 |
| 003 | Pricing structure and tax treatment                                                      | [003](../decisions/003-pricing-and-tax-defaults.md)                                   |
| 004 | Roadmap priority                                                                         | [004](../decisions/004-roadmap-priority.md)                                           |
| 005 | Rollout windows gate plan defaults only                                                  | [005](../decisions/005-rollout-windows.md)                                            |
| 006 | PR-only merges to `main`; guarded hosted migrations                                      | [006](../decisions/006-main-and-migrations.md)                                        |
| 007 | Resume the control plane with supervised support                                         | [007](../decisions/007-supervised-support-and-audited-resumption.md)                  |
| 008 | Permission-scoped platform search and record navigation                                  | [008](../decisions/008-platform-search-and-record-navigation.md)                      |
| 009 | Operational workflows on existing platform stores                                        | [009](../decisions/009-platform-operational-workflows.md)                             |
| 010 | Database-local operational jobs and measured alerts                                      | [010](../decisions/010-operational-worker-and-observed-alerts.md)                     |
| 011 | Route-first grouped Settings workspace                                                   | [011](../decisions/011-settings-information-architecture.md)                          |
| 012 | Audit workflow settings transactionally                                                  | [012](../decisions/012-workflow-settings-audit.md)                                    |
| —   | Practice: accountant seats, client-owned records, elevated partner access, partner tiers | [decisions.md](../decisions.md)                                                       |
| —   | Competitor references inform workflow completeness only, never visual design             | [ORIGINALITY_AND_REFERENCE_POLICY](../premium-ui/ORIGINALITY_AND_REFERENCE_POLICY.md) |

## Pending decisions (owner input needed)

1. Staging: Supabase preview branch vs separate project (cost) — [DEPLOYMENT.md](../operations/DEPLOYMENT.md).
2. Retire or fix Cloudflare Workers and `paxaris/streakbooks`.
3. Inventory accounting model (valuation method, COGS posting) before building stock.
4. Branch protection and required checks once staging exists.
