# StreakBooks — Deployment and release architecture

> **Verified:** 2026-11-30. `[V]` verified · `[A]` assumption to confirm. Environment variable **names** only; never values.

## Targets

| Target                             | What it deploys                                                        | Trigger                                          | Status                                                                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Vercel `streak-books/streak-books` | **Production app `app.streakbooks.com`** (+ `streak-books.vercel.app`) | Every push to `main` → production; PRs → preview | `[V]` #127 and #128 merges went live automatically.                                                                                |
| Vercel `paxaris/streakbooks`       | Preview builds of the same repo                                        | PRs                                              | `[V]` builds green; team not authorised for the integration; role unknown.                                                         |
| Cloudflare Workers `streakbooks`   | Unknown                                                                | Every commit                                     | `[V]` **fails on every commit, including `main`**; logs not reachable from automation.                                             |
| Supabase GitHub integration        | Migrations on `qugoaaizclvkzesptovm`                                   | **Every push to `main`**                         | `[V]` PR #129 (`903706b`): `20261130120000_revoke_internal_definer_execute` was applied to production within seconds of the merge. |

**Consequence:** a merge to `main` is a production release of code **and of every new migration** (verified 2026-11-30 with #129). There is no gate between them today (no branch protection, no required checks).

## Environments

| Environment | Database                                             | App                   | Status                                       |
| ----------- | ---------------------------------------------------- | --------------------- | -------------------------------------------- |
| Production  | `qugoaaizclvkzesptovm` (Postgres 17, ap-southeast-2) | Vercel `streak-books` | `[V]`                                        |
| Preview     | **same production database** `[A]`                   | Vercel previews       | Previews must not run destructive actions.   |
| Staging     | **none**                                             | —                     | `docs/ENV_AND_DEPLOYMENT.md` prescribes one. |

## Recommended staging (needs approval: recurring cost)

> **Verified 2026-11-30 (later):** a free staging project cannot be created either — the owner account already has its 2 active free projects (Supabase counts every organisation where the user is owner/admin). Options: pause/delete one of those projects, or upgrade (owner decision; currently deferred 1–2 months for beta).
>
> **Verified 2026-11-30:** creating a branch on `qugoaaizclvkzesptovm` fails with _"Branching is supported only on the Pro plan or above"_. The organisation is not on Pro, so Option A first needs a plan upgrade (Pro is a recurring charge), and Option B needs either Pro or a second free-tier project (free projects pause after inactivity and have no branching). Until one is approved, authenticated database behaviour is verified on the full local/CI migration replay (`test:full-replay:postgres`, Postgres 17), which uses the real RLS, MFA and permission helpers with synthetic JWT claims, but no real Auth sign-in.

**Option A — Supabase preview branch (recommended).** A branch of `qugoaaizclvkzesptovm` created without data; all migrations replay onto it. Supabase charges **$0.01344 per branch-hour on Micro (≈ $0.32/day, ≈ $10/month if left running)**; branch compute gets no compute credits and is not covered by the spend cap (Supabase pricing/branching docs, checked 2026-11-30). Create for a validation window, delete afterwards.

**Option B — separate staging project.** Matches `ENV_AND_DEPLOYMENT.md`; costs a full project's compute continuously (Micro ≈ $10/month beyond the Pro plan's credit); needs its own Auth/redirect configuration and a Vercel environment pointing at it.

**Staging validation plan (either option):**

1. **Migration validation** — replay all migrations; confirm `supabase_migrations.schema_migrations` matches `main`; run advisors (expect no new ERROR/WARN).
2. **Test accounts** — synthetic only: platform owner ×2, finance ×1, support ×1; company A owner/accountant/viewer; company B owner. No customer data.
3. **MFA process** — enrol TOTP for each staff account; verify `aal1` sessions are refused by platform RPCs and `mfa_aal2_required` tables.
4. **Tenant isolation smoke** — company A user calls each module's list/detail/write RPC with company B ids → `42501`/empty.
5. **Billing scenarios** — Stripe test clocks and Razorpay test mode only (`test:billing:sandbox:*`); never live keys.
6. **Feature admin (PR #126)** — owner draft/edit/publish path, finance review path, rollout create/stale-edit/kill-switch visibility.
7. **Rollback** — every migration header carries reverse steps; restore point recorded before applying to production.

## Release process (proposed)

1. Short-lived branch → PR → all `quality.yml` jobs green (Cloudflare excluded until fixed or retired).
2. PRs with migrations: staging validation evidence in the PR, restore point confirmed, owner approval comment.
3. Merge (squash). Verify Vercel production deployment READY and, for migrations, hosted `schema_migrations` and advisors.
4. Delete the branch.

**Branch protection (do after staging exists):** require `validate`, the `postgres` matrix and `browser-fixtures`; require PRs; disallow force-push. Do not require the Cloudflare check while it fails on `main`.

## Environment variable names (from `.env.example` / `docs/ENV_AND_DEPLOYMENT.md`; values never recorded)

`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, service-role key (server only), provider keys for Stripe/Razorpay (test and live separated), AI limits (`AI_MAX_REQUESTS_PER_HOUR`, `AI_MAX_CONTEXT_CHARS`, `AI_MAX_OUTPUT_TOKENS`). Vercel project env configuration was **not** inspected.
