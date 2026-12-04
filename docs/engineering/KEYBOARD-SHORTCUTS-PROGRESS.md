# Keyboard productivity — implementation progress

This initial reviewable slice replaces the two existing search hotkeys with validated, account-wide preferences and adds the settings card to Personal Preferences and Profile. It reuses the existing global preference table and command palettes. No transaction execution is registered.

## Remaining scope
- Dedicated deep-linked settings page, profile management, import/export, cross-device concurrent edit policy, category resets and shortcut discoverability throughout menus.
- Audit every route, control, grid, module and existing keydown listener; integrate actual permission-aware action handlers through existing navigation/dirty-state guards. Do not list unimplemented actions as working.
- Context scopes, centralized dispatcher, keyboard-grid editing, transaction-specific commands and workflow authorization tests.
- Browser/OS collision matrix and accessibility testing; the current allowlist is intentionally conservative and cannot detect every OS/browser interception.
- Verify existing preference table permissions, account isolation, persistence, authenticated workflows, TypeScript, lint, build, CI and deployment before release. No hosted migration was performed.

## Second slice
Dedicated personal settings route, portable versioned import/export, category reset,
desktop sidebar binding, and shared runtime dispatcher added. Runtime ambiguity fails
closed. Import is validated and requires replacement confirmation. No posting actions.

## Benchmark (official vendor documentation)
- Xero: https://central.xero.com/0/article/Tips-and-shortcuts-US — global navigation,
  invoice shortcuts, grid navigation/edit modes.
- Odoo: https://www.odoo.com/documentation/18.0/applications/essentials/keyboard_shortcuts.html —
  command palette, module navigation, record actions.
- QuickBooks: https://quickbooks.intuit.com/learn-support/en-us/help-article/product-setup/keyboard-shortcuts-quickbooks-online/L49aUqVh2_US_en_US —
  transaction actions and shortcut reference; 50+ shortcuts across transaction forms,
  banking, lists and reporting per vendor release documentation.

Remaining: full action inventory and integration, profiles, grid editing, permission tests,
browser conflict matrix, concurrency control, accessibility, hosted RLS and release gates.
Prior CI run 47379610398 failed all 20 jobs; job log downloads returned BlobNotFound and
no step records. Root cause not verified. Do not bypass checks.

## Third slice
Named account-wide profile snapshots now support create, apply, update and delete.
Profile names and bindings are validated on the server. The existing preference table
is reused, with a separate preference key for snapshots. Read-only hosted inspection
confirmed the table has RLS enabled and an authenticated ALL policy with both USING
and WITH CHECK restricting user_id to auth.uid(). This is metadata verification only,
not authenticated end-to-end RLS testing. The second CI run 47381212272 also failed all
20 jobs; validate logs returned BlobNotFound. A standalone TypeScript compile of the
copied keybindings module and 20 isolated Node assertions passed; full repo checks
remain unverified. No migration, merge or deployment.

## Fourth slice
Navigation shortcuts are generated from canonical primary menus and launcher items,
with parent, entry and root permission checks and duplicate-path consolidation.
Unrestricted admin/portal routes are intentionally excluded pending access review.
Bindings are opt-in and disabled while a transaction or embedded settings is active.
No direct posting, payment or approval operations are registered. The pure catalog
compiled with strict TypeScript and passed 14 isolated Node assertions on fixture
menus; integration tests against the actual application are added but not run.
Third CI run 47381607456 failed 20 jobs and returned no validate steps. The local
terminal cannot resolve github.com for a clone; full local CI cannot be executed here.

Vendor references refreshed:
- https://central.xero.com/0/article/Tips-and-shortcuts
- https://www.odoo.com/documentation/18.0/applications/essentials/keyboard_shortcuts.html
- https://quickbooks.intuit.com/learn-support/en-us/help-article/product-setup/keyboard-shortcuts-quickbooks-online/L49aUqVh2_US_en_US

Remaining gaps include transaction grids, context-sensitive form actions, all
submodule routes beyond the canonical navigation menus, live RBAC testing, RLS
least privilege review, cross-device concurrency, browser/accessibility and release.
