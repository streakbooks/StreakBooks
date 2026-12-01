-- Product catalogue read model and industry dependency validation on the FULL migration replay.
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
CREATE FUNCTION pg_temp.as_user(_uid uuid, _aal text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal,
    'session_id', ('e' || substr(_uid::text, 2))::uuid, 'iat', extract(epoch from now())::bigint)::text, false) $$;
CREATE FUNCTION pg_temp.industry(_code text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT i FROM jsonb_array_elements(public.platform_product_catalogue() -> 'industries') i WHERE i ->> 'code' = _code $$;
CREATE FUNCTION pg_temp.version(_code text) RETURNS integer LANGUAGE sql AS $$
  SELECT (pg_temp.industry(_code) ->> 'version')::integer $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d4000000-0000-4000-8000-0000000000' || x)::uuid, x || '@catalogue.test'
    FROM unnest(ARRAY['f1', 'f2', 'f3', 'a1', 'a2']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@catalogue.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d4000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d4000000-0000-4000-8000-0000000000f2', 'platform_finance'),
  ('d4000000-0000-4000-8000-0000000000f3', 'platform_support');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, is_demo, industry_code) VALUES
  ('d4000000-0000-4000-8000-00000000c001', 'Catalogue School', 'GB', 'GBP', 12, 31, 'UTC', 'd4000000-0000-4000-8000-0000000000a1', false, 'education'),
  ('d4000000-0000-4000-8000-00000000c002', 'Catalogue Demo School', 'GB', 'GBP', 12, 31, 'UTC', 'd4000000-0000-4000-8000-0000000000a2', true, 'education');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d4000000-0000-4000-8000-00000000c001', 'd4000000-0000-4000-8000-0000000000a1', 'owner', 'active');
SELECT set_config('linkbooks.trusted', 'off', false);
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.feature_dependencies WHERE feature_key = 'bank_feeds' AND other_key = 'bank_import' AND kind = 'requires'),
  'The seeded dependency bank_feeds requires bank_import exists');

SET ROLE authenticated;
-- Access.
SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_product_catalogue()$$, '42501', NULL, 'A customer owner cannot read the product catalogue');
SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_product_catalogue()$$, '42501', NULL, 'Platform finance has no features.view');
SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_product_catalogue()$$, '42501', NULL, 'Platform support has no features.view');
SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.err($$SELECT public.platform_product_catalogue()$$, '42501', NULL, 'The catalogue requires MFA');

SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok(jsonb_array_length(public.platform_product_catalogue() -> 'industries') >= 8, 'Every seeded industry is listed');
SELECT pg_temp.ok((public.platform_product_catalogue() ->> 'canManage')::boolean, 'A platform owner can manage the catalogue');
SELECT pg_temp.ok((pg_temp.industry('education') ->> 'customers')::int = 1, 'Customer counts exclude demo companies');
SELECT pg_temp.ok(jsonb_array_length(public.platform_product_catalogue() -> 'dependencies') > 0, 'The dependency graph is returned');

-- Dependency validation.
SELECT pg_temp.err(format($$SELECT public.platform_set_industry_features('education', '[{"featureKey":"bank_import","eligible":false}]', %s, 'Break bank feeds')$$, pg_temp.version('education')),
  '23514', 'requires', 'Making a required feature ineligible while its dependant stays eligible is refused');
SELECT pg_temp.ok(jsonb_array_length(pg_temp.industry('education') -> 'rules') = 0, 'A refused change leaves no rules behind');
SELECT pg_temp.ok((public.platform_set_industry_features('education',
  '[{"featureKey":"bank_import","eligible":false},{"featureKey":"bank_feeds","eligible":false}]', pg_temp.version('education'),
  'Schools do not reconcile bank feeds') ->> 'changed')::int = 2, 'Both features can be made ineligible together');
SELECT pg_temp.ok(jsonb_array_length(pg_temp.industry('education') -> 'dependencyIssues') = 0, 'No dependency issue remains');
SELECT pg_temp.err(format($$SELECT public.platform_set_industry_features('education', '[{"featureKey":"bank_feeds","eligible":true}]', %s, 'Re-enable dependant only')$$, pg_temp.version('education')),
  '23514', 'requires', 'Re-enabling a dependant without its requirement is refused');
SELECT pg_temp.ok((public.platform_set_industry_features('education',
  '[{"featureKey":"bank_import","eligible":null}]', pg_temp.version('education'), 'Bank import back by default') ->> 'changed')::int = 1,
  'A requirement can be restored while its dependant stays ineligible');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_product_catalogue() -> 'history') h
                           WHERE h ->> 'entityId' = 'education' AND h ->> 'action' = 'industry.features_set'
                             AND h ->> 'reason' = 'Schools do not reconcile bank feeds'),
  'Industry history records each change with its reason');
SELECT pg_temp.err($$SELECT public.platform_set_industry_features('education', '[{"featureKey":"bank_import","eligible":false}]', 1, 'Stale')$$,
  '40001', NULL, 'Stale versions are still refused');
SELECT pg_temp.err(format($$SELECT public.platform_set_industry_features('general_business', '[{"featureKey":"bank_import","eligible":false}]', %s, 'GB')$$, pg_temp.version('general_business')),
  '55000', NULL, 'General business still keeps every feature eligible');

-- Platform finance cannot change industry rules.
SELECT pg_temp.as_user('d4000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_set_industry_features('education', '[{"featureKey":"bank_import","eligible":false}]', 99, 'Finance')$$,
  '42501', NULL, 'Platform finance cannot change industry eligibility');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_product_catalogue()$$, '42501', NULL, 'Anonymous callers cannot read the catalogue');
RESET ROLE;
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'private.industry_dependency_issues(text)', 'EXECUTE'),
  'The dependency helper is not callable by app users');

BEGIN;
DROP FUNCTION IF EXISTS public.platform_product_catalogue();
SELECT pg_temp.ok(to_regprocedure('public.platform_product_catalogue()') IS NULL, 'The documented rollback runs');
ROLLBACK;
