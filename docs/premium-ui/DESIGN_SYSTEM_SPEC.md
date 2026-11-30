# StreakBooks design system — target specification

> Extends [LINKBOOKS_DESIGN_SYSTEM.md](./LINKBOOKS_DESIGN_SYSTEM.md) (tokens, palettes, chrome) — it does
> **not** introduce a second system. Originality rules: [ORIGINALITY_AND_REFERENCE_POLICY.md](./ORIGINALITY_AND_REFERENCE_POLICY.md).
> Assessed 2026-11-30.

## 1. Inventory (what exists)

| Layer         | Exists                                                                                                         | Notes                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Tokens        | `src/styles.css` (≈690 custom properties), `--lb-*` density, semantic money/status colours                     | Single source; 8 palettes + custom, light/dark                    |
| Typography    | Inter (UI), IBM Plex Mono (amounts)                                                                            | Scale not documented as tokens                                    |
| Primitives    | 47 Radix/shadcn components in `src/components/ui`                                                              | Buttons, inputs, selects, dialogs, sheets, tables, tabs, calendar |
| Shared chrome | `AppShell`, `CompanySwitcher`, `GlobalSearch`, `NotificationBell`, `ThemeToggle`, `PageHeader`, `ModuleSubnav` | Shell exists for the customer app                                 |
| Workspaces    | `ListWorkspace`, `RecordWorkspace`, `TransactionWorkspace`, `WorkspaceInsights`                                | `check:workspace` — 395 surfaces compose shared chrome            |
| States        | `LoadingState`, `EmptyState`, `ErrorState`, `QueryErrorState`, `ConfirmDialog`, `StatusBadge`                  | `check:empty`, `check:error-retry` gates                          |
| Accounting UI | `EditableLineItemGrid`, `TotalsSummary`, `formatMoney`/`formatAmount` (exact minor units)                      | Running-balance tables built per screen                           |

## 2. Gaps found

1. **No permission-denied / upgrade state component** — screens either hide actions or show raw errors. Needed for the entitlement engine.
2. **Platform Administration uses tabs inside one page** rather than its own navigation shell.
3. **Typography scale** (display/title/body/caption/numeric) not exposed as tokens; screens use ad-hoc Tailwind sizes.
4. **Financial table pattern** (debit/credit columns, running balance, opening/closing rows, brackets for negatives) is re-implemented per screen (account detail, GL, journals).
5. **Period selector** (financial year, month, custom) has no shared component.
6. **Charts** use `components/ui/chart.tsx` without shared financial chart conventions.
7. `check:visual-coverage` fails on `main` (KI-13), so visual regressions are not gated.
8. Native browser `confirm()` is still used in 87 places (for example journal reversal); these should move to `ConfirmDialog`.

## 3. Target components (build or consolidate)

| Component         | Contract                                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AccessState`     | Renders _not permitted_ (role) vs _not in plan/industry_ (entitlement, with upgrade/contact action) vs _disabled_ (kill switch). Reads the reason from the evaluator; never guesses.                              |
| `FinancialTable`  | Columns: date, reference (link), description, debit, credit, running balance; optional opening/closing rows; `formatMoney` with brackets; sticky header; horizontal scroll on mobile; caption for screen readers. |
| `PeriodPicker`    | Financial-year aware (company year end), presets (this month, quarter, FY, last FY), custom range with validation.                                                                                                |
| `PlatformShell`   | Platform Admin navigation (Overview, Features, Industries, Plans, Add-ons, Promotions, Trials, Customers, Analytics, Audit) using the same tokens and `PageHeader`.                                               |
| Typography tokens | `--lb-text-display/title/heading/body/caption` and numeric tabular style.                                                                                                                                         |

## 4. Rules every screen follows

- Page header with title, description, breadcrumbs and one primary action; secondary actions grouped.
- Lists: search, filters, sort, pagination (server-side when unbounded), empty, loading and error states.
- Forms: labels, inline validation messages from the server's wording, disabled state while pending.
- Sensitive actions: `ConfirmDialog` stating the consequence; never `window.confirm`.
- Amounts: exact minor units end to end; currency formatting via `formatMoney`; negative in brackets in financial tables; tabular numerals.
- Status: `StatusBadge` from persisted status only.
- Accessibility: axe-clean, keyboard reachable, 44 px coarse targets, visible focus, reduced motion.
- Responsive: verified at 1440, 1280, 768 and 390 px; no page-level horizontal scroll.

## 5. Adoption plan

| Step | Scope                                   | Gate                                             |
| ---- | --------------------------------------- | ------------------------------------------------ |
| D1   | `AccessState` + typography tokens       | Used by entitlement UI slice                     |
| D2   | `FinancialTable` + `PeriodPicker`       | Adopted by account detail, GL, TB                |
| D3   | `PlatformShell`                         | Platform sections moved without behaviour change |
| D4   | Replace remaining `window.confirm`      | Lint rule                                        |
| D5   | Fix KI-13 and re-enable visual coverage | CI                                               |
