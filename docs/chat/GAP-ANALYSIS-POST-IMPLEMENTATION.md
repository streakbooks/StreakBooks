# Post-implementation gap analysis (2026-11-17)

> This is the original implementation snapshot. The follow-up below records the
> current security patch and verification; it does not certify hosted production.

## Delivered

- Unified `messaging_*` schema, RLS, outbox, DM/group/record/portal RPCs  
- Messages workspace + Discuss across core finance/HR records  
- Membership lifecycle, attachments, digests, retention, rate limits  
- Production locks: external portal kill-switch, realtime outbox publication  
- Migrations applied to linked Supabase; PR #224 on main  

## Remaining before “Production Verified”

| Gap | Severity | Notes |
| --- | -------- | ----- |
| Two-browser realtime E2E | High for Phase 1 verified | Scaffolded; run with fixtures |
| Portal isolation E2E | High before unlock | Customer/vendor flags locked |
| Firm multi-client live proof | Medium | Gated scaffold |
| Quality CI re-enabled | Medium | Workflow still commented |
| Voice/video provider | Low | Fail-closed optional |

## Honest status (updated 2026-12-03)

The authorization hardening is merged, and the hosted migration ledger records migration `20261202232252` as applied to `qugoaaizclvkzesptovm`. The repository records no automatic backups/PITR for that Free-plan project and contains no matching pre-apply backup evidence; the backup precondition therefore cannot be certified. Internal messaging is **not Production Verified**: authenticated two-browser and firm-access E2E, authenticated staging/production acceptance, and reliable provider-backed email delivery are still unverified. External portals remain fail-closed. Do not set `MESSAGING_EXTERNAL_PORTALS_ENABLED=1` until portal isolation E2E passes.

## Follow-up security review (2026-12-02)

- `openRecordDiscussion` now validates the requested visibility against the registered record adapter and rejects customer/vendor visibility, which must use the dedicated portal flow.
- The additive migration `20261202232252_messaging_record_discussion_authorization.sql` applies the supported record-type list and required module permission inside the `SECURITY DEFINER` RPC. It derives canonical relative deep links from the record type and ID, and repairs supported existing record links.
- Verification on this branch: all 428 migrations replayed against a disposable local PostgreSQL 19 database; the messaging security SQL passed structural and direct-RPC checks for permission denial, external visibility denial, cross-module visibility denial, unsupported record types, and canonical deep links. The clean dependency install, full unit suite, and required local repository gates passed; GitHub CI remains a separate check.
- `npm audit` reported no vulnerabilities after the transitive `cross-spawn` and `ws` updates.
- The hosted migration ledger records `20261202232252` as applied. Matching pre-apply backup evidence for `qugoaaizclvkzesptovm` is absent from the release record; investigate and reconcile the already-applied change before any further hosted migrations.
- Authenticated two-browser realtime, portal-isolation and firm-access E2E, provider-backed email delivery, and authenticated staging/production acceptance have not been executed. External portal messaging remains locked. StreakConnect is not marked Production Verified.
