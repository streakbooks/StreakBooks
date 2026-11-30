-- Security: remove direct EXECUTE on internal SECURITY DEFINER helpers that have no caller check.
--
-- Found in the 2026-11-30 security review (docs/security/SECURITY_REVIEW.md, SEC-01..SEC-03):
-- * billing_migration_* (UPI/e-mandate plan migration state) — any signed-in user could read
--   another company's migration (plans, amounts, provider ids) and insert or transition
--   migrations. The app calls them only through the server-side service-role client
--   (src/lib/billing/upi-migration.server.ts).
-- * billing_company_for_provider_subscription — maps a provider subscription id to a company;
--   called only by webhooks with the service-role client (src/lib/billing/webhooks.ts).
-- * messaging_write_audit — anyone, including anonymous callers, could write audit events into
--   any company's messaging audit log.
-- * messaging_next_seq, next_journal_number, payroll_seed_default_components — cross-tenant
--   reads/writes when called directly.
--
-- Every in-database caller of these functions is itself SECURITY DEFINER owned by postgres,
-- so they keep working: privileges are checked against the function owner, not the end user.
-- Behaviour, signatures and data are unchanged; only who may call them directly changes.
--
-- Idempotent. Reverse: GRANT EXECUTE ON FUNCTION <each signature below> TO authenticated
-- (and TO anon for messaging_write_audit / messaging_next_seq) — not recommended.

-- Service-role only (server code using the service-role client).
REVOKE EXECUTE ON FUNCTION public.billing_migration_by_checkout(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_by_new_subscription(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_by_old_subscription(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_due(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_get(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_insert(uuid, uuid, text, text, text, text, text, text, text, integer, integer, integer, integer, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_open_for_company(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_migration_transition(uuid, text[], text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.billing_company_for_provider_subscription(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_migration_by_checkout(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_by_new_subscription(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_by_old_subscription(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_due(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_get(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_insert(uuid, uuid, text, text, text, text, text, text, text, integer, integer, integer, integer, boolean, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_open_for_company(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_migration_transition(uuid, text[], text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_company_for_provider_subscription(text, text) TO service_role;

-- Internal helpers: called only from other SECURITY DEFINER functions owned by postgres.
REVOKE EXECUTE ON FUNCTION public.messaging_write_audit(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.messaging_next_seq(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.next_journal_number(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.payroll_seed_default_components(uuid) FROM PUBLIC, anon, authenticated;
