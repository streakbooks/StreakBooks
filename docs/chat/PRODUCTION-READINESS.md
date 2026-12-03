# Messaging production readiness

**Status (updated 2026-12-03):** The record-discussion authorization migration passed isolated PostgreSQL replay and direct-RPC authorization checks. The hosted Supabase ledger records `20261202232252` as applied to `qugoaaizclvkzesptovm`; the repository release log says this project is on the Free plan without automatic backups/PITR, and historical backup notes identify a different project. No matching pre-apply backup evidence is recorded, so the migration's backup precondition cannot be certified. Production verification remains incomplete, and portal flags remain fail-closed.

## Go-live gates

| Gate | Status |
| ---- | ------ |
| Messaging foundation migrations (`20261117120000`–`20261117220000`) | Historical delivery evidence in PR #224; verify hosted migration ledger before release |
| Record discussion permission/deep-link hardening (`20261202232252`) | Passed isolated full replay and direct-RPC SQL checks; hosted ledger records it as applied; matching pre-apply backup evidence is absent from the release record |
| RLS enabled on core messaging tables | Structural SQL verifies |
| Demo orgs messaging enabled; live orgs opt-in via settings | Yes |
| Customer/vendor portal messaging | **Locked** until `MESSAGING_EXTERNAL_PORTALS_ENABLED=1` |
| Cron endpoints require `STREAKBOOKS_CRON_SECRET` | Yes (`digest`, `retention`, `outbox`) |
| Retention purge execute | Fail-closed unless `MESSAGING_RETENTION_PURGE_EXECUTE=1` |
| Dual-browser realtime E2E | Scaffolded; not executed; run with `STREAKBOOKS_E2E_MESSAGING=1` before claiming Phase 1 verified |
| Quality CI workflow | Active on push, pull request and manual dispatch; see `.github/workflows/quality.yml` |

## Production defaults

- `messaging_settings.enabled` — false for new orgs; true for demo seed  
- `allow_customer` / `allow_vendor` — false; app + SQL lock  
- `allow_ai_assist` / `allow_voice_video` — false  
- Chat never posts/pays/approves ledger state  

## Remaining production gates

- Investigate and record the safety evidence for the already-applied migration. The repository records no automatic backups/PITR for `qugoaaizclvkzesptovm`, and its historical backup evidence is for another project. Do not claim the backup precondition was met or run additional hosted migrations until the release owner reconciles the gap and records a target-specific recovery plan.
- Run authenticated internal two-browser realtime, portal isolation, and firm multi-client E2E with approved fixtures.
- Verify actual email delivery and retry/diagnostic behavior with the configured provider.
- The current Supabase health check reports `reporting-worker` at 5/5 recent requests returning 5xx. Existing reporting acceptance records the provider key and verified sender as unconfigured; configure them and verify the alert clears before calling business email delivery production-ready.
- Production deployment is not verified. PR #159 Vercel contexts report that the private organization repository cannot deploy on the Hobby plan; the connected Vercel account also lacks access to the `streak-books` team scope.
- Complete authenticated staging acceptance and production smoke tests after deployment. Do not treat local migration replay or fixture tests as hosted evidence.

## Operator unlock (external portals only)

1. Pass portal isolation E2E (`STREAKBOOKS_E2E_MESSAGING_PORTAL=1`).  
2. Set `MESSAGING_EXTERNAL_PORTALS_ENABLED=1` on the server.  
3. Toggle customer/vendor flags per organisation in Messages settings (confirm prompt).  

## Rollback

Disable `messaging_settings.enabled` for the org. Do not DROP messaging tables with retained audit data without authorisation. PITR restore for schema rollback, then `migration repair --status reverted` only after restore.
