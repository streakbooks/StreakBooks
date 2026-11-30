-- Industries foundation + single evaluator (winning_entitlements) on the FULL migration replay.
-- Platform calls use real platform_role()/session/MFA checks; customer calls use RLS.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _state text, _msg text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state OR (_msg IS NOT NULL AND position(_msg IN SQLERRM) = 0) THEN
      RAISE EXCEPTION 'FAIL %: expected % "%" got % (%)', _l, _state, _msg, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected % but succeeded', _l, _state;
END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _aal text, _session uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal,
    'session_id', _session, 'iat', extract(epoch from now())::bigint)::text, false) $$;
-- Evaluates as the system (no end-user claims), for assertions only.
CREATE FUNCTION pg_temp.decision(_c uuid, _k text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE _claims text := current_setting('request.jwt.claims', true); _r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  _r := public.winning_entitlements(_c, NULL) -> _k;
  PERFORM set_config('request.jwt.claims', coalesce(_claims, ''), true);
  RETURN _r;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES
  ('d1000000-0000-4000-8000-0000000000f1', 'platform-owner@ind.test'), ('d1000000-0000-4000-8000-0000000000f2', 'platform-finance@ind.test'),
  ('d1000000-0000-4000-8000-0000000000a1', 'owner-a@ind.test'), ('d1000000-0000-4000-8000-0000000000a2', 'accountant-a@ind.test'),
  ('d1000000-0000-4000-8000-0000000000b1', 'owner-b@ind.test');
INSERT INTO auth.sessions (id, user_id, aal) SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@ind.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d1000000-0000-4000-8000-0000000000f1', 'platform_owner'), ('d1000000-0000-4000-8000-0000000000f2', 'platform_finance');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by) VALUES
  ('d1000000-0000-4000-8000-00000000c0a1', 'Industry Tenant A', 'GB', 'GBP', 12, 31, 'UTC', 'd1000000-0000-4000-8000-0000000000a1'),
  ('d1000000-0000-4000-8000-00000000c0b1', 'Industry Tenant B', 'GB', 'GBP', 12, 31, 'UTC', 'd1000000-0000-4000-8000-0000000000b1');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d1000000-0000-4000-8000-00000000c0a1', 'd1000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('d1000000-0000-4000-8000-00000000c0a1', 'd1000000-0000-4000-8000-0000000000a2', 'accountant', 'active'),
  ('d1000000-0000-4000-8000-00000000c0b1', 'd1000000-0000-4000-8000-0000000000b1', 'owner', 'active');
SELECT set_config('linkbooks.trusted', 'off', false);
-- A catalogue-default feature that company A has today.
CREATE TEMP TABLE k AS SELECT key FROM public.billing_features WHERE default_enabled ORDER BY key LIMIT 1;
GRANT SELECT ON k TO authenticated;
CREATE TEMP TABLE baseline AS SELECT public.winning_entitlements('d1000000-0000-4000-8000-00000000c0a1', NULL) d;

SELECT pg_temp.ok((SELECT count(*) FROM public.companies WHERE industry_code <> 'general_business') = 0, 'Every existing company starts in general business');
SELECT pg_temp.ok((SELECT count(*) FROM public.industry_features WHERE industry_code = 'general_business') = 0, 'General business makes every feature eligible');
SELECT pg_temp.ok((pg_temp.decision('d1000000-0000-4000-8000-00000000c0a1', (SELECT key FROM k)) ->> 'allowed')::boolean, 'The test feature is allowed before any industry rule');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_each((SELECT d FROM baseline)) e WHERE e.value ->> 'source' = 'industry'), 'No decision comes from an industry for general business');

SET ROLE authenticated;
-- Platform owner defines an industry and its package.
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000f1', 'aal2', 'e1000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"clinics","name":"Clinics","status":"active"}', NULL, '')$$, 'P0001', 'reason', 'Industry changes require a reason');
SELECT pg_temp.ok((public.platform_upsert_industry('{"code":"clinics","name":"Clinics","status":"active"}', NULL, 'New clinic package') ->> 'version')::int = 1, 'A platform owner creates an industry');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"clinics","name":"Clinic","status":"active"}', 7, 'Stale edit')$$, '40001', NULL, 'A stale industry edit is refused');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"Bad Code","name":"x"}', NULL, 'Bad code')$$, '22023', NULL, 'An invalid industry code is refused');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"general_business","name":"General business","status":"retired"}', 1, 'Try retire')$$, '55000', NULL, 'General business cannot be deactivated');
SELECT pg_temp.err($$SELECT public.platform_set_industry_features('general_business', '[{"featureKey":"x","eligible":false}]', 1, 'Try restrict')$$, '55000', NULL, 'General business cannot be restricted');
SELECT pg_temp.err(format($$SELECT public.platform_set_industry_features('clinics', '[{"featureKey":"no_such_feature","eligible":false}]', 1, 'Bad key')$$), '22023', 'Unknown feature', 'Unknown feature keys are refused');
SELECT pg_temp.ok((public.platform_set_industry_features('clinics', jsonb_build_array(jsonb_build_object('featureKey', (SELECT key FROM k), 'eligible', false)), 1, 'Clinics do not use this') ->> 'version')::int = 2,
  'A platform owner marks a feature ineligible for the industry');
-- Platform finance cannot change the catalogue.
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000f2', 'aal2', 'e1000000-0000-4000-8000-0000000000f2');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"spas","name":"Spas"}', NULL, 'Finance tries')$$, '42501', NULL, 'Platform finance cannot edit industries');
-- Platform owner without MFA is refused.
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000f1', 'aal1', 'e1000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"spas","name":"Spas"}', NULL, 'No MFA')$$, '42501', NULL, 'Industry admin requires MFA');

-- Customers choose their industry through the audited function only.
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000a2', 'aal1', 'e1000000-0000-4000-8000-0000000000a2');
SELECT pg_temp.err($$SELECT public.set_company_industry('d1000000-0000-4000-8000-00000000c0a1', 'clinics')$$, '42501', NULL, 'An accountant cannot change the industry');
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000b1', 'aal1', 'e1000000-0000-4000-8000-0000000000b1');
SELECT pg_temp.err($$SELECT public.set_company_industry('d1000000-0000-4000-8000-00000000c0a1', 'clinics')$$, '42501', NULL, 'Another company''s owner cannot change it');
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000a1', 'aal1', 'e1000000-0000-4000-8000-0000000000a1');
SELECT pg_temp.err($$SELECT public.set_company_industry('d1000000-0000-4000-8000-00000000c0a1', 'education')$$, '22023', 'available industry', 'A draft industry cannot be chosen');
SELECT pg_temp.err($$UPDATE public.companies SET industry_code = 'clinics' WHERE id = 'd1000000-0000-4000-8000-00000000c0a1'$$, '42501', 'Settings', 'A direct update of the industry is refused');
SELECT pg_temp.ok((SELECT count(*) FROM public.industries WHERE code = 'education') = 0, 'Customers do not see draft industries');
SELECT pg_temp.ok((public.set_company_industry('d1000000-0000-4000-8000-00000000c0a1', 'clinics') ->> 'changed')::boolean, 'The owner moves the company to an active industry');
RESET ROLE;

-- Evaluator behaviour.
SELECT pg_temp.ok((SELECT d ->> 'source' = 'industry' AND NOT (d ->> 'allowed')::boolean FROM (SELECT pg_temp.decision('d1000000-0000-4000-8000-00000000c0a1', (SELECT key FROM k)) d) x),
  'An ineligible feature is denied by the industry');
SELECT pg_temp.ok((pg_temp.decision('d1000000-0000-4000-8000-00000000c0b1', (SELECT key FROM k)) ->> 'allowed')::boolean, 'Other companies are unaffected');
INSERT INTO public.entitlement_overrides (feature_key, effect, source, scope, scope_id, reason, approval_status)
  VALUES ((SELECT key FROM k), 'allow', 'grant', 'business', 'd1000000-0000-4000-8000-00000000c0a1', 'Customer grant', 'approved');
SELECT pg_temp.ok((pg_temp.decision('d1000000-0000-4000-8000-00000000c0a1', (SELECT key FROM k)) ->> 'source') = 'industry', 'A customer grant does not override industry ineligibility');
INSERT INTO public.feature_rollouts (feature_key, mode, reason) VALUES ((SELECT key FROM k), 'killed', 'Emergency');
SELECT pg_temp.ok((pg_temp.decision('d1000000-0000-4000-8000-00000000c0a1', (SELECT key FROM k)) ->> 'source') = 'kill_switch'
  AND (pg_temp.decision('d1000000-0000-4000-8000-00000000c0b1', (SELECT key FROM k)) ->> 'source') = 'kill_switch', 'The kill switch still overrides everything');
DELETE FROM public.feature_rollouts WHERE feature_key = (SELECT key FROM k) AND mode = 'killed';
SET ROLE authenticated;
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000f1', 'aal2', 'e1000000-0000-4000-8000-0000000000f1');
SELECT public.platform_set_industry_features('clinics', jsonb_build_array(jsonb_build_object('featureKey', (SELECT key FROM k), 'eligible', null)), 2, 'Make eligible again');
SELECT pg_temp.err($$SELECT public.platform_upsert_industry('{"code":"clinics","name":"Clinics","status":"retired"}', 3, 'Retire in use')$$, '55000', 'Move every company', 'An industry in use cannot be retired');
RESET ROLE;
SELECT pg_temp.ok((SELECT d ->> 'source' = 'grant' AND (d ->> 'allowed')::boolean FROM (SELECT pg_temp.decision('d1000000-0000-4000-8000-00000000c0a1', (SELECT key FROM k)) d) x),
  'Removing the rule makes the feature eligible again (the grant now wins over the default)');

-- Audit.
SELECT pg_temp.ok((SELECT count(*) FROM public.platform_audit WHERE entity_type = 'industry' AND entity_id = 'clinics'
  AND action IN ('industry.created', 'industry.features_set')) = 3, 'Industry changes are in the platform audit with reasons');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_events WHERE company_id = 'd1000000-0000-4000-8000-00000000c0a1' AND action = 'company.industry_changed'
  AND details ->> 'from' = 'general_business' AND details ->> 'to' = 'clinics') = 1, 'The company industry change is audited');

-- Direct writes.
SET ROLE authenticated;
SELECT pg_temp.as_user('d1000000-0000-4000-8000-0000000000f1', 'aal2', 'e1000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.err($$INSERT INTO public.industry_features (industry_code, feature_key, eligible) VALUES ('clinics', 'x', false)$$, '42501', NULL, 'Industry packages cannot be written directly, even by platform staff');
SELECT pg_temp.err($$UPDATE public.industries SET status = 'retired' WHERE code = 'clinics'$$, '42501', NULL, 'Industries cannot be updated directly');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err('SELECT 1 FROM public.industries', '42501', NULL, 'Anonymous callers cannot read industries');
RESET ROLE;
