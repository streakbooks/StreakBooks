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
