-- Assertions for 20261130120000_revoke_internal_definer_execute.sql (run after the migration).
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

CREATE FUNCTION pg_temp.ok(_cond boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce(_cond, false) THEN RAISE EXCEPTION 'FAIL %', _label; END IF;
  RAISE NOTICE 'PASS %', _label;
END $$;

CREATE TEMP TABLE targets (sig text, service boolean);
INSERT INTO targets VALUES
  ('public.billing_migration_by_checkout(uuid)', true),
  ('public.billing_migration_by_new_subscription(text)', true),
  ('public.billing_migration_by_old_subscription(text)', true),
  ('public.billing_migration_due(integer)', true),
  ('public.billing_migration_get(uuid)', true),
  ('public.billing_migration_insert(uuid, uuid, text, text, text, text, text, text, text, integer, integer, integer, integer, boolean, uuid, text)', true),
  ('public.billing_migration_open_for_company(uuid)', true),
  ('public.billing_migration_transition(uuid, text[], text, jsonb)', true),
  ('public.billing_company_for_provider_subscription(text, text)', true),
  ('public.messaging_write_audit(uuid, text, text, text, jsonb)', false),
  ('public.messaging_next_seq(uuid)', false),
  ('public.next_journal_number(uuid)', false),
  ('public.payroll_seed_default_components(uuid)', false);

SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM targets t
  WHERE has_function_privilege('anon', t.sig, 'EXECUTE')), 'Anonymous callers cannot execute any internal helper');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM targets t
  WHERE has_function_privilege('authenticated', t.sig, 'EXECUTE')), 'Signed-in users cannot execute any internal helper directly');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM targets t
  JOIN pg_proc p ON p.oid = t.sig::regprocedure
  WHERE EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')),
  'No internal helper is executable by PUBLIC');
SELECT pg_temp.ok((SELECT bool_and(has_function_privilege('service_role', t.sig, 'EXECUTE')) FROM targets t WHERE t.service),
  'The service-role client keeps access to billing migration and webhook helpers');

-- A signed-in user is refused directly ...
SET ROLE authenticated;
DO $$
BEGIN
  PERFORM public.messaging_write_audit('00000000-0000-4000-8000-0000000000c1', 'forged', 'message', 'x');
  RAISE EXCEPTION 'FAIL direct messaging_write_audit call succeeded';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'PASS A signed-in user cannot forge messaging audit events';
END $$;
DO $$
BEGIN
  PERFORM public.billing_migration_get('00000000-0000-4000-8000-0000000000d1');
  RAISE EXCEPTION 'FAIL direct billing_migration_get call succeeded';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'PASS A signed-in user cannot read billing migrations directly';
END $$;
-- ... but existing definer callers still reach the helpers with the owner's privileges.
SELECT pg_temp.ok(public.fixture_definer_caller('00000000-0000-4000-8000-0000000000c1') = 2,
  'Definer callers still run the internal helpers');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_sink WHERE action = 'message.sent') = 1
  AND NOT EXISTS (SELECT 1 FROM public.audit_sink WHERE action = 'forged'),
  'Only the legitimate audit event was written');

SET ROLE service_role;
SELECT pg_temp.ok(public.billing_migration_get('00000000-0000-4000-8000-0000000000d1') IS NULL,
  'The service role can still call billing_migration_get');
RESET ROLE;
