# Keyboard productivity — implementation progress

This initial reviewable slice replaces the two existing search hotkeys with validated, account-wide preferences and adds the settings card to Personal Preferences and Profile. It reuses the existing global preference table and command palettes. No transaction execution is registered.

## Remaining scope
- Dedicated deep-linked settings page, profile management, import/export, cross-device concurrent edit policy, category resets and shortcut discoverability throughout menus.
- Audit every route, control, grid, module and existing keydown listener; integrate actual permission-aware action handlers through existing navigation/dirty-state guards. Do not list unimplemented actions as working.
- Context scopes, centralized dispatcher, keyboard-grid editing, transaction-specific commands and workflow authorization tests.
- Browser/OS collision matrix and accessibility testing; the current allowlist is intentionally conservative and cannot detect every OS/browser interception.
- Verify existing preference table permissions, account isolation, persistence, authenticated workflows, TypeScript, lint, build, CI and deployment before release. No hosted migration was performed.
