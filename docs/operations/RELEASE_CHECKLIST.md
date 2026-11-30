# StreakBooks — Release checklist

Use for every PR that will be merged to `main` (a merge deploys production — see [DEPLOYMENT.md](./DEPLOYMENT.md)). Paste the completed list into the PR.

## Every PR

- [ ] Branch is short-lived and up to date with `main` (merge, never force-push).
- [ ] `quality.yml`: `validate`, every `postgres` job and `browser-fixtures` green. Record the run link.
- [ ] Vercel preview READY.
- [ ] No secrets, `.env` files or generated builds committed (`check:repository`).
- [ ] New screens: loading/empty/error states, permission-aware actions, 375 px and 1280 px checked, axe clean (`docs/engineering/NEW-MODULE-DEFINITION-OF-DONE.md`).
- [ ] `docs/architecture/PROJECT_CONTEXT.md`, `docs/product/*` and `docs/operations/KNOWN_ISSUES.md` updated if behaviour changed.
- [ ] Final report per `docs/engineering/FINAL-REPORT-STANDARD.md`.
- [ ] After merge: add a row to [RELEASE_LOG.md](./RELEASE_LOG.md) with the merge SHA, deployment and migration result.

## PRs with migrations (production database change)

- [ ] Migration is additive and idempotent; reverse steps in its header.
- [ ] Postgres test covers the change (and a negative control for security fixes).
- [ ] Validated on staging (when it exists): replay, advisors, affected journeys.
- [ ] Restore point / PITR confirmed for `qugoaaizclvkzesptovm` (AGENTS.md: target-specific backup evidence).
- [ ] Owner approval recorded on the PR.
- [ ] After merge: hosted `schema_migrations` contains the version; advisors show no new ERROR/WARN; smoke the affected screen.

## Billing and accounting changes

- [ ] No live payment keys enabled; sandbox suites only.
- [ ] Webhooks remain authoritative; no entitlement from redirects.
- [ ] Posting stays balanced, idempotent and reversible; period locks honoured; regression suites green.
