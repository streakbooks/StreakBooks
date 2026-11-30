# StreakBooks — Migration status

> **Snapshot 2026-11-30 (09:20 UTC)**, verified against GitHub `main` @ `7af0d77` and the hosted
> `supabase_migrations.schema_migrations` of `qugoaaizclvkzesptovm` (read-only query).
> Update this file in every PR that adds, renumbers or applies a migration.

## Three separate statuses

| Status                    | Meaning                                                                                                                | How it is verified                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Committed**             | The file is on `main` in `supabase/migrations/`.                                                                       | `git ls-tree origin/main supabase/migrations`                                                             |
| **Replay-verified**       | Applied from an empty Postgres 17 together with every earlier migration, and its tests pass.                           | `npm run test:full-replay:postgres` (CI job `postgres (test:full-replay:postgres)`) plus the module suite |
| **Applied in production** | The version is recorded in hosted `supabase_migrations.schema_migrations` **and** the objects it creates were checked. | Read-only SQL after the merge; recorded in `docs/operations/RELEASE_LOG.md`                               |

A merge to `main` applies new migrations to production automatically (Supabase GitHub integration, verified with #129, #126, #136). Merging is therefore a production release; the owner approves every merge that adds a migration.

## Current state

|                                     | Count                | Latest                                          |
| ----------------------------------- | -------------------- | ----------------------------------------------- |
| Committed on `main`                 | 417                  | `20261130170000_journal_drafts` (418 with #142) |
| Applied in production               | 417                  | `20261130170000` (verified after #140)          |
| In Git but not in production        | 0                    | —                                               |
| In production but not in Git        | 0                    | —                                               |
| Duplicate versions                  | 0                    | —                                               |
| Replay from empty (CI, Postgres 17) | 418 / 418 incl. #142 | about 12 s                                      |

Production is on the Supabase **Free** plan: no automatic backups, no point-in-time recovery, no branching. Backup evidence for each hosted migration is a read-only snapshot of every object it touches plus a rollback proven on a disposable replay (see `RELEASE_LOG.md`).

### Historical irregularities (applied — never rename)

75 of the 414 applied versions are not valid clock times (hour 24–61 or minute 60+, for example `20261019240000`, `20261102610000`, `20261107159000`, `20261128280000`). They are unique and sort correctly, which is all the migrator needs. **They must not be renamed:** production records them by version.

## Pending migrations in open PRs

| PR                                   | Migration                                     | Original version | Problem found                                                      | Action                                                                                                                                                                                                                                                   | Replay                                                                 | Production                        |
| ------------------------------------ | --------------------------------------------- | ---------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------- |
| #115 Real Estate hierarchy           | `20261130150000_real_estate_hierarchy_guards` | `20261128281000` | Out of order                                                       | Renumbered; rollback verified                                                                                                                                                                                                                            | ✅                                                                     | ✅ applied 2026-11-30 (`7acb920`) |
| #113 Gym & Fitness                   | `20261130160000_gym_fitness_management`       | `20261128380000` | Out of order; conflicts                                            | Merged main, renumbered, suite in CI                                                                                                                                                                                                                     | ✅                                                                     | ✅ applied 2026-11-30 (`49dbc32`) |
| #140 Journal drafts                  | `20261130170000_journal_drafts`               | —                | —                                                                  | Additive: `journal_drafts`, `journal_draft_events`, 4 definer RPCs; revokes direct writes on `journals`/`journal_lines`. Upgrade check vs production: `post_journal` identical (`4a33bbd3…`), names free, 0 draft rows in `journals`. Rollback verified. | ✅ local full replay (417) + drafts suite (56) + 2-session concurrency | ✅ applied 2026-11-30 (`7d68f7d`) |
| PR (open) #142 Industries foundation | `20261130180000_industries_foundation`        | —                | Sorts after `20261130170000` (#140, now applied) — order satisfied | Additive: `industries`, `industry_features`, `companies.industry_code` (default `general_business`), audited RPCs, guard trigger; evaluator gains industry rank 3. Upgrade check: evaluator identical (`db5b6da0…`), names free. Rollback verified.      | ✅ local full replay (418) + industries suite (31)                     | Not applied (approved; merging)   |
| #124 Education (draft)               | 14 files `20261128290000` … `20261129030000`  | —                | All 14 sort before production's latest                             | **Not changed** (active draft by another contributor). Must be renumbered after the last merged version before release, keeping their relative order.                                                                                                    | CI green on its branch                                                 | Not applied                       |

Rule for renumbering: only a migration **never applied anywhere** may get a new version; choose the next free version after production's latest and after any other PR queued ahead of it; keep relative order inside a PR; update code, scripts and docs that cite the version.

## Release checklist for a PR with migrations

1. Branch up to date with `main`; `check:migrations` and migration identity check pass.
2. Every new version is later than production's latest and unique across open PRs.
3. Full replay from empty passes, plus the module's Postgres suite (RLS, cross-company, roles, MFA where relevant, idempotency).
4. Upgrade-from-production: functions/tables the migration replaces are identical in production and in `main`'s replay before the change (hash comparison).
5. Rollback written in the migration header and executed on a disposable replay.
6. Pre-merge read-only snapshot of affected production objects.
7. Owner approves the merge. After merge: version present in production, objects and grants verified, Vercel READY, no runtime errors; recorded in `RELEASE_LOG.md`.

## What cannot be verified without staging

- Real Supabase Auth sign-in (email/password, OTP, MFA enrolment and step-up) driving the UI.
- Supabase-hosted behaviour that the local replay stubs: `auth`, `storage`, `realtime`, `vault`, `pg_cron`, `pg_net` (extensions are commented out in replay).
- Edge functions, email delivery and webhooks against a real project.
- Performance on production-sized data.

Staging options are in `docs/operations/DEPLOYMENT.md`. Free projects: the owner account already has its two active free projects (Supabase counts every organisation it owns or administers); the second project is not visible to this session's Supabase connection, so whether it can be reused for staging needs the owner. Nothing has been paused, deleted or modified.
