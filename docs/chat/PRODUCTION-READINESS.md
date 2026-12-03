# Messaging production readiness

**Status (updated 2026-12-03):** The record-discussion authorization migration has passed isolated PostgreSQL replay and direct-RPC authorization checks. The hosted Supabase migration ledger now records `20261202232252` as applied to `qugoaaizclvkzesptovm`. This confirms the ledger state only; a target-specific backup artifact was not available to inspect in this review. Production verification remains incomplete, and portal flags remain fail-closed.

## Go-live gates

| Gate | Status |
| ---- | ------ |
| Messaging foundation migrations (`20261117120000`–`20261117220000`) | Historical delivery evidence in PR #224; verify hosted migration ledger before release |
| Record discussion permission/deep-link hardening (`20261202232252`) | Passed isolated full replay and direct-RPC SQL checks; hosted migration ledger records it as applied on 2026-12-03; backup evidence not independently verified in this review |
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

- Reconcile the release record with the target-specific backup evidence for `qugoaaizclvkzesptovm`; this review could confirm the hosted migration ledger entry but could not retrieve the backup artifact. Do not run additional hosted migrations until that evidence is located and attached to the release record.
- Run authenticated internal two-browser realtime, portal isolation, and firm multi-client E2E with approved fixtures.
- Verify actual email delivery and retry/diagnostic behavior with the configured provider.
- The current Supabase health check reports `reporting-worker` at 5/5 recent requests returning 5xx. Existing reporting acceptance records the provider key and verified sender as unconfigured; configure them and verify the alert clears before calling business email delivery production-ready.
- Complete authenticated staging acceptance and production smoke tests after deployment. Do not treat local migration replay or fixture tests as hosted evidence.

## Operator unlock (external portals only)

1. Pass portal isolation E2E (`STREAKBOOKS_E2E_MESSAGING_PORTAL=1`).  
2. Set `MESSAGING_EXTERNAL_PORTALS_ENABLED=1` on the server.  
3. Toggle customer/vendor flags per organisation in Messages settings (confirm prompt).  

## Rollback

Disable `messaging_settings.enabled` for the org. Do not DROP messaging tables with retained audit data without authorisation. PITR restore for schema rollback, then `migration repair --status reverted` only after restore.
