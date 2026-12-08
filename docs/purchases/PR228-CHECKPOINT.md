# PR 228 implementation checkpoint

Resume in the f989 StreakBooks worktree on codex/purchase-enterprise-pr228. Publish only to streakbooks/StreakBooks branch codex/supplier-confirmations-20261206. Compare git status, HEAD and the PR head before continuing. The last remote checkpoint at recovery was 637d0978 on base 5c6f7564.

Recovered work includes migration and rollback 20261207084500, demo seed changes, the PostgreSQL runner, payment-browse and payment-posting fixtures and payment-posting and payment-write-boundary integration tests. TypeScript passed. The isolated suite passed 221 assertions including eight concurrency scenarios and rollback checks. The rollback deliberately retains revoked privileges. No hosted change or real payment occurred.

The FX extension passed 229 assertions including eight concurrency scenarios. USD gain and loss, AP carrying value, bank, journal balance and replay passed against the production posting functions in isolated fixtures. Local build, bundle gate, changed-file ESLint, 13 browser fixtures and eight migration checks passed. The first full test run timed out in two reporting tests during concurrent build and browser work. Recheck the latest full run before release.

The Supabase project reported ACTIVE_HEALTHY. Hosted history ended at 20261206110000 and lacked all seven subsequent procurement migrations. No E2E credentials were present in the process environment. Vercel reported private organisation repository ineligibility on Hobby.

Next inspect the PR head and CI annotations, then exercise the supplier payment reversal and later-allocation FX triggers against the same test ledger. Verify the full demo seed twice on a dedicated authenticated staging organisation before release. Review the eight skipped tests and the pending release gates. Check git status for any work newer than this checkpoint.

Release remains pending target-specific backup and restore evidence for qugoaaizclvkzesptovm, hosted migration replay, authenticated staging, CI and Vercel eligibility. Prior Actions billing and Vercel Hobby restrictions must be rechecked. Continue release approvals, budgets, commitments, inventory and all remaining work in the competitive matrix and QA register. Do not merge on this checkpoint alone.
The full replay using npm.cmd test -- --maxWorkers=3 passed 5,081 tests with eight skipped across 734 files. Neither timeouts nor assertions were relaxed. The payment protection commit contains all recovered changes listed above.

## Advance settlement follow-up

Migration 20261207150000 uses the payment and bill rates and allocated_on for subsequent FX recognition. Voiding before a subsequent allocation fails. Reversals use the requested date. The isolated supplier payment suite passed 236 assertions including eight concurrency scenarios and rollback. Next test repeated payment seeding and inconsistent legacy links, then continue payment release and procurement budget controls. See DEFERRED-RELEASE.md for independent external gates.

## Demo replay

The extracted seedSupplierPayment consumer passed six fixture cases within 27 demo tests. The RPC replay path no longer increments created counts. Next add a stable retry key to the bill payment panel and implement release controls for single and batch RPCs. Keep full authenticated repeat seeding in the deferred register.

## Pre-merge review of e13b2284 and quick-payment retries

Confirmed 43 commits and 79 files from 5c6f7564 before this increment. The four interrupted payment-release files and checkpoint are preserved separately at 4612e4e89951625e0c6583966fd5e21928a3370c. Keep that branch intact. Continue on a new branch based on merged main with that commit integrated.

Quick bill payments now reuse a request key for identical retries on the mounted form and replace it on changed instructions or confirmed success. The two new tests cover both boundaries. This does not deduplicate independent forms or reloads.

Two report exports exceeded five seconds under overlapping workloads. With build contention removed, all 736 files passed with two workers, 5,089 passing tests and eight skipped. No timeouts or assertions changed. TypeScript, repository-wide zero-warning lint, build, bundle, repository, migrations, modules, UI, navigation, lookups and 14 section/route checks passed. The four isolated browser suites passed 13 purchase, 128 UI, 118 platform and seven banking tests. No authenticated staging was implied.

The purchase runner passed 236 assertions with eight races and rollback. Local PostgreSQL 19 applied 448 migrations from empty and ran the 24 full-schema scenarios, draft concurrency and education rollback/replay. Its temporary cluster did not finish fast shutdown before the cleanup deadline. Confirmed the exact temporary path and PID, stopped the disposable server and verified directory removal. The other SQL suites ran with local process transport replacing the absent Docker socket. The adapter needed Node's native async stderr handling and the tax race helper. Both affected suites passed on rerun.

PostgreSQL 17.10 compatibility verification completed locally across all 18 quality workflow database suites using native binaries and isolated clusters. All 448 migrations replayed from empty, 24 full-schema scenarios passed, concurrent draft submission posted once, and education rollback/replay passed. The purchase suite passed 236 assertions including eight races and rollback. The eight skipped unit cases are opt-in Stripe Test Clock and Razorpay sandbox cases. Hosted targets remain unchanged. Deploy the database changes before the dependent application routes.
