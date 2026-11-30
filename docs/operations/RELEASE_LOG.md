# StreakBooks — Release and evidence log

Every merge to `main` deploys production (Vercel `streak-books` → `app.streakbooks.com`) and applies new migrations to `qugoaaizclvkzesptovm` (Supabase GitHub integration, verified 2026-11-30). Record each release here with its evidence. Newest first.

## 2026-11-30

| Order | PR                                                                                                                       | Merge commit         | Change                                                                        | Production deployment                      | Migrations (hosted)                                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------ | -------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6     | [#133](https://github.com/streakbooks/StreakBooks/pull/133)                                                              | `54d62c1`            | Full migration replay harness + 10 full-schema suites in CI                   | READY                                      | none added (412, latest `20261130120000`)                                                                                                                   |
| 5     | [#132](https://github.com/streakbooks/StreakBooks/pull/132)                                                              | `a32128d`            | Tax GL review suite fixed (test-only) and run in CI                           | READY                                      | none added                                                                                                                                                  |
| 4     | [#131](https://github.com/streakbooks/StreakBooks/pull/131)                                                              | `337ac33`            | Product/screen inventories, security review, deployment/release docs          | READY (`dpl_2Zg7dtfBCyEoKGsis75maAxwUwhA`) | none added                                                                                                                                                  |
| 3     | [#130](https://github.com/streakbooks/StreakBooks/pull/130)                                                              | `4362ee0`            | Six existing Postgres harnesses added to CI                                   | READY (`dpl_EbJbbTpDQziT3xPqYe4sSH7Hyx6u`) | none added                                                                                                                                                  |
| 2     | [#129](https://github.com/streakbooks/StreakBooks/pull/129)                                                              | `903706b`            | **Security** SEC-01..03: revoke direct EXECUTE on 13 internal definer helpers | READY (`dpl_6hTVCjYDxLrB1yqBhyNaQDywYYAs`) | `20261130120000_revoke_internal_definer_execute` **auto-applied** within seconds; verified 13/13 closed for anon/authenticated, 13/13 kept for service_role |
| 1     | [#128](https://github.com/streakbooks/StreakBooks/pull/128), [#127](https://github.com/streakbooks/StreakBooks/pull/127) | `378afe3`, `1c2d46f` | CI fixes on `main`; PROJECT_CONTEXT.md                                        | READY                                      | none added                                                                                                                                                  |

**Post-release checks (after each merge):** `quality.yml` green on the merge commit (Cloudflare Workers excluded — fails on every commit, KI-03); Vercel production READY; `GET /auth` 200 on the production deployment; Vercel runtime errors: none in the 3 h window; hosted `schema_migrations` = 412 = files on `main`.

### Test evidence (CI, `main` @ `54d62c1`)

| Gate                        | Result                                                                                                                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`                  | ✅ repository, migrations, typecheck, lint, vitest, modules, UI, navigation, lookups, build, bundle                                                                                                                                                   |
| `postgres` matrix (17 jobs) | ✅ firm-access, workflows, tax master, **tax GL review**, platform, banking, POS, nonprofit, **purchase orders**, **documents**, **accountant**, **correction approvals**, **workpaper items**, **real estate**, **security grants**, **full replay** |
| Full replay                 | ✅ 412/412 migrations from empty (13 s locally); 10 full-schema suites                                                                                                                                                                                |
| `browser-fixtures`          | ✅ (stubbed server functions — not database evidence)                                                                                                                                                                                                 |

Bold = newly running in CI on 2026-11-30.

### Screenshots

None recorded. Authenticated screens need a signed-in session, and previews point at the production database; screenshots will be captured on staging (see [DEPLOYMENT.md](./DEPLOYMENT.md)). Browser-fixture tests (including axe and 375/1280 px viewport checks for feature administration) are the current UI evidence.

### Not released

- **PR #126** (feature administration) — blocked until staging migration, MFA, RLS and authenticated smoke tests pass. Requires an approved staging environment.

### Remaining gaps (see [KNOWN_ISSUES.md](./KNOWN_ISSUES.md), [../security/SECURITY_REVIEW.md](../security/SECURITY_REVIEW.md))

SEC-04 leaked-password protection off · SEC-05 definer-function lint · SEC-09 payroll table write grants · KI-01 no staging · KI-03 Cloudflare · KI-04 remaining suites without runners · KI-07 inventory not implemented.
