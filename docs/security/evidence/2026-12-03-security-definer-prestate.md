# Supabase security migration pre-state evidence

**Target:** `qugoaaizclvkzesptovm` only
**Captured:** 2026-12-03, read-only catalog query
**Candidate:** `20261203130000_security_definer_execute_hardening.sql`

This candidate changes only function ACLs and one function configuration. It does not modify rows,
tables, or financial records. The production project is on the Free plan without automatic backup
or point-in-time recovery, so this records the exact target objects before release.

| Function | Definition MD5 | `proconfig` before | Effective execute roles before |
| --- | --- | --- | --- |
| `public.document_internal_notes_before_insert()` | `8fbb0d13f8a2fff3053cca7e560ae22a` | `search_path=public` | owner `postgres`, `PUBLIC`, `anon`, `authenticated`, `service_role` |
| `public.list_company_app_install_requests(uuid)` | `d483bbd48c8caf963b8ba0e067d3d206` | `search_path=public` | owner `postgres`, `PUBLIC`, `anon`, `authenticated`, `service_role` |
| `public.realestate_internal_status_allowed(text,text)` | `aa41dfaf1dd276e9521886cd6e85df4d` | none | owner `postgres`, `service_role` |

The query also retrieved each complete `pg_get_functiondef` result. The source definitions match the
repository versions at `20261025400400_document_notes_and_activity.sql`,
`20261107158000_marketplace_connections_foundation.sql`, and
`20261128232000_real_estate_foundation.sql`; the MD5 values above identify the exact live bodies.

## Intended post-state

- Document trigger helper: owner-only execute privilege. The existing trigger remains attached to
  `document_internal_notes`; trigger behavior and the function body are unchanged.
- Marketplace reader: authenticated and owner execution remain; `PUBLIC` and `anon` are removed.
  Its existing company-membership and `appstore.*` permission checks remain unchanged.
- Real-estate status predicate: function body and grants are unchanged; set `search_path` to the
  empty string so only implicitly searched `pg_catalog` built-ins resolve.

## Disposable rollback evidence

The migration, the existing internal-helper-grant suite, the new helper-grant assertions and the
reverse SQL were run on a disposable local PostgreSQL 19 database. Rollback restored the recorded
synthetic ACL/configuration baseline; reapplying the migration passed the post-state assertions.
No production DDL was executed. PostgreSQL 17 full-history replay and hosted post-apply checks are
still required before release.
