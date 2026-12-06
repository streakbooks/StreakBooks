# Global Create and Edit Workspace Standard

StreakBooks has one canonical Create New action registry at `src/lib/create-new/registry.ts`. It owns global action labels, permissions and canonical destinations. Module lists, dashboard shortcuts, recent actions, contextual creation and direct links must navigate to the same workflow. Do not build a parallel form for another entry point.

## Shared architecture

- Authenticated routes remain under `src/routes/_authenticated/`; reusable route screens live in `src/screens/` and components.
- `AppShell` owns organization context, global controls, unsaved-work protection and transaction-mode navigation.
- `resolveWorkspaceMode` classifies creation, edit, import, reconciliation and dedicated transaction routes.
- `resolveWorkspaceProfile` derives responsive content width from the canonical path. `TransactionWorkspace` and the Bill workspace consume the profile.
- Use `TransactionWorkspace`, `FormGrid`, `FormControlShell`, existing domain line editors, totals and sticky actions when those slots apply. Master-data forms, reports and document capture should use their appropriate shared pattern instead of a transaction grid.
- Existing services continue to own calculations, validation, tax, permissions, approvals, audit and posting. UI actions remain disabled or fail closed until their backend capability is authorized.

## Responsive profiles

| Profile    | Use                                                         |
| ---------- | ----------------------------------------------------------- |
| Fluid      | Lists, reports and full-canvas work                         |
| Wide       | Sales, purchases, banking and journal entry with line grids |
| Standard   | Short or moderate forms                                     |
| Focused    | Contact, product, project and asset master data             |
| Split-Pane | Document upload, inbox and capture with supporting context  |

Profiles define maximum desktop content width and always contract to the viewport. Split panes keep `min-width: 0` on the main content and move secondary context into a drawer at narrower viewports. Density preferences and shared tokens continue to control controls, grids and spacing.

## Adding a workflow

1. Add one canonical action to `src/lib/create-new/registry.ts` when it belongs in global Create New. Reuse the destination from module navigation and related-record entry points.
2. Register an authenticated route and keep the reusable screen in `src/screens/` or a shared component. Maintain route metadata and search validation in route registration.
3. Confirm `resolveWorkspaceMode` treats the route as a transaction workspace and add a `resolveWorkspaceProfile` case if the default classification is unsuitable.
4. Preserve existing workflow services, permission checks, audit and unsaved-change handling. Do not route posting or validation through `is_demo`.
5. Add route/profile coverage tests and run the relevant `check:ui`, `check:navigation`, `check:modules`, `check:bundle`, and workflow tests.
6. Review desktop, tablet and mobile layouts, keyboard operation, focus return, loading/error states and permission-disabled actions.

## Reference use

Xero screenshots and supplied illustrations are usability references for capability coverage only. Keep StreakBooks typography, colors, controls, tokens and component expression. Do not copy reference branding, CSS, source assets, or screen-for-screen geometry.
