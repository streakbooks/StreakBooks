# New Module Definition of Done

All newly added routes/modules are subject to the StreakBooks premium design and functional acceptance contract (master prompt Section 20). Copy this checklist into every feature PR that adds a module, submenu, nested route, portal page, settings panel, dialog, drawer, wizard or report screen.

| #   | Gate                                                                                                                                                                                                                   | Result (PASS / N/A + reason / BLOCKED) |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| a   | Route coverage: registered in router, inventory and `MODULE_REGISTRY`                                                                                                                                                  |                                        |
| a1  | Settings coverage recorded in `MODULE_SETTINGS_COVERAGE`. List the Settings destination and permissions for configurable modules. For modules without configuration, record the reason.                                |                                        |
| a2  | For each editable preference, identify its default, validation, authorised writer, audit record and consumer. Link a test demonstrating how changing the preference changes behaviour.                                 |                                        |
| b   | Visual/UX: `AppShell` (if authenticated), `PageHeader` / `ListWorkspace` / `RecordWorkspace`, tokens, themes                                                                                                           |                                        |
| b1  | Creation/edit routes use the canonical Create New destination where applicable, shared AppShell, route-aware workspace mode and a tested responsive workspace profile. Related entry points reuse the canonical route. |                                        |
| c   | State variants: loading, empty, error, forbidden, offline/partial as applicable                                                                                                                                        |                                        |
| d   | Real action/back-end contract: no dummy posting/pay/approve controls                                                                                                                                                   |                                        |
| e   | RBAC/RLS and cross-company isolation verified (deny paths included)                                                                                                                                                    |                                        |
| e1  | Permission namespace registered in `src/lib/permissions.ts` + owner/admin matrix                                                                                                                                       |                                        |
| e2  | `role_permissions` seeded in a versioned Supabase migration (`ON CONFLICT DO NOTHING`)                                                                                                                                 |                                        |
| e3  | Access catalogue entries for every new permission key                                                                                                                                                                  |                                        |
| e4  | `npm run check:modules` passes (`check-module-permissions` + contracts)                                                                                                                                                |                                        |
| f   | Migration/rollback documented when schema changes                                                                                                                                                                      |                                        |
| g   | Loading/errors/empty copy is honest                                                                                                                                                                                    |                                        |
| h   | Responsive + accessibility (keyboard, focus, labels, contrast, targets)                                                                                                                                                |                                        |
| h1  | Check desktop, tablet and mobile widths; split panes preserve a shrinkable main pane and move secondary context into a drawer at narrower widths.                                                                      |                                        |
| i   | Tests + screenshots for the new surface                                                                                                                                                                                |                                        |
| j   | Originality/license review for new assets                                                                                                                                                                              |                                        |
| k   | Docs updated (`docs/premium-ui/*`, module README)                                                                                                                                                                      |                                        |
| l   | Merge evidence (PR/commit on authoritative `main`)                                                                                                                                                                     |                                        |

**Fail closed:** scaffolded create/post/pay buttons remain disabled until (d) and (e) pass.

**Commands:**

```powershell
npm.cmd run check:modules
npm.cmd run check:ui
npm.cmd run check:navigation
npm.cmd test -- --run src/lib/settings/capability-registry.test.ts src/lib/settings/registry.test.ts
npm.cmd run typecheck
```
