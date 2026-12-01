-- Plans and pricing workspace on the FULL migration replay: catalogue read model, plan creation and
-- editing, four-eyes publishing and the publish-time dependency check.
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
CREATE FUNCTION pg_temp.plan(_code text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT p FROM jsonb_array_elements(public.platform_plan_catalogue() -> 'plans') p WHERE p ->> 'code' = _code $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d5000000-0000-4000-8000-0000000000' || x)::uuid, x || '@plans.test'
    FROM unnest(ARRAY['f1', 'f2', 'f3', 'f4', 'a1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@plans.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d5000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d5000000-0000-4000-8000-0000000000f2', 'platform_owner'),
  ('d5000000-0000-4000-8000-0000000000f3', 'platform_finance'),
  ('d5000000-0000-4000-8000-0000000000f4', 'platform_support');
SELECT set_config('linkbooks.trusted', 'off', false);
CREATE TEMP TABLE tpl AS
  SELECT v.plan_code, v.id AS version_id,
         (SELECT count(*) FROM public.plan_version_limits l WHERE l.version_id = v.id) AS limits
    FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
   WHERE v.status = 'published' AND v.price_book AND bp.pricing_source = 'price_book'
   ORDER BY v.plan_code LIMIT 1;
CREATE TEMP TABLE legacy AS SELECT code FROM public.billing_plans WHERE pricing_source = 'legacy' ORDER BY code LIMIT 1;
GRANT SELECT ON tpl, legacy TO authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM tpl) = 1, 'The replay has a published price-book plan to copy from');

SET ROLE authenticated;
-- Access.
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_plan_catalogue()$$, '42501', NULL, 'A customer cannot read the plan catalogue');
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000f4', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_plan_catalogue()$$, '42501', NULL, 'Platform support cannot read the plan catalogue');
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"x1","name":"X"}', 'No MFA')$$, '42501', NULL, 'Plan changes need MFA');

-- Create.
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"Bad Code","name":"X","monthlyUsdMinor":100}', 'Bad')$$,
  '22023', 'Plan code', 'Invalid plan codes are refused');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus"}', 'No price')$$,
  '22023', 'monthly USD', 'A new plan needs a monthly base price');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus","monthlyUsdMinor":"12.5"}', 'Decimal price')$$,
  '22023', 'whole numbers', 'Prices must be whole minor units');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus","monthlyUsdMinor":2900,"templatePlan":"no_such_plan"}', 'Bad template')$$,
  '22023', 'no published version', 'Copying features needs a published template');
SELECT pg_temp.ok((public.platform_upsert_plan(jsonb_build_object('code', 'growth_plus', 'name', 'Growth Plus',
  'summary', 'For growing teams', 'audience', 'Small businesses', 'rank', 25, 'sortOrder', 25,
  'trialEnabled', true, 'trialDays', 14, 'monthlyUsdMinor', 2900, 'yearlyUsdMinor', 29000,
  'templatePlan', (SELECT plan_code FROM tpl)), 'Launch Growth Plus') ->> 'status') = 'draft',
  'A platform owner creates a plan with a first draft version');
SELECT pg_temp.ok((pg_temp.plan('growth_plus') ->> 'isPublic')::boolean = false AND (pg_temp.plan('growth_plus') ->> 'pricingSource') = 'price_book'
  AND (pg_temp.plan('growth_plus') ->> 'trialDays')::int = 14, 'The new plan is a hidden price-book plan with its trial');
SELECT pg_temp.ok(jsonb_array_length(pg_temp.plan('growth_plus') -> 'priceInputs') = 2
  AND jsonb_array_length(pg_temp.plan('growth_plus') -> 'versions' -> 0 -> 'prices') = 2,
  'Base price inputs and the draft version prices are created');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.plan_version_limits l JOIN public.plan_versions v ON v.id = l.version_id
                    WHERE v.plan_code = 'growth_plus') = (SELECT limits FROM tpl),
  'Features are copied from the template plan''s live version');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.plan_versions WHERE plan_code = 'growth_plus' AND status = 'published'),
  'Nothing is live until the version is published');
SET ROLE authenticated;

-- Edit.
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus","monthlyUsdMinor":3000}', 'Sneak a price')$$,
  '22023', 'new plan version', 'Prices cannot be changed by editing the plan');
SELECT pg_temp.err($$SELECT public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus","isPublic":true}', 'Show early')$$,
  '55000', 'Publish a version', 'An unpublished plan cannot be shown publicly');
SELECT pg_temp.ok((public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus+","summary":"Now with more","rank":25,"sortOrder":25,"trialEnabled":true,"trialDays":21}', 'Rename before launch') ->> 'created')::boolean = false,
  'A plan''s catalogue settings can be edited');
SELECT pg_temp.ok((pg_temp.plan('growth_plus') -> 'versions' -> 0 ->> 'name') = 'Growth Plus+'
  AND (pg_temp.plan('growth_plus') ->> 'trialDays')::int = 21, 'Edits reach the open draft version');
SELECT pg_temp.err(format($$SELECT public.platform_upsert_plan('{"code":"%s","name":"Legacy"}', 'Edit legacy')$$, (SELECT code FROM legacy)),
  '55000', 'Legacy', 'Legacy plans are not edited here');

-- Four-eyes publish, then visibility.
SELECT pg_temp.err(format($$SELECT public.platform_price_action('publish', '{"versionId":"%s"}', 'Self publish')$$,
  (pg_temp.plan('growth_plus') -> 'versions' -> 0 ->> 'id')), '42501', 'Another platform owner', 'The author cannot publish their own draft');
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.ok((public.platform_price_action('publish', jsonb_build_object('versionId', pg_temp.plan('growth_plus') -> 'versions' -> 0 ->> 'id'), 'Second owner approves') ->> 'status') = 'published',
  'A second owner publishes the plan');
SELECT pg_temp.ok((public.platform_upsert_plan('{"code":"growth_plus","name":"Growth Plus+","summary":"Now with more","rank":25,"sortOrder":25,"trialEnabled":true,"trialDays":21,"isPublic":true}', 'Go public') ->> 'code') = 'growth_plus',
  'A published plan can be shown publicly');

-- A version that breaks a dependency cannot go live.
RESET ROLE;
INSERT INTO public.plan_versions (plan_code, version_no, status, name, visibility, created_by, reason, price_book)
VALUES ('growth_plus', 2, 'draft', 'Growth Plus+', 'draft', 'd5000000-0000-4000-8000-0000000000f1', 'Broken draft', true);
INSERT INTO public.plan_prices (version_id, currency, billing_interval, amount_minor, strategy)
SELECT v.id, 'USD', 'month', 2900, 'BASE' FROM public.plan_versions v WHERE v.plan_code = 'growth_plus' AND v.version_no = 2;
INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
SELECT v.id, x.k, x.e, NULL FROM public.plan_versions v,
  (VALUES ('bank_feeds', true), ('bank_import', false)) x(k, e)
 WHERE v.plan_code = 'growth_plus' AND v.version_no = 2
ON CONFLICT (version_id, feature_key) DO UPDATE SET enabled = EXCLUDED.enabled;
SET ROLE authenticated;
SELECT pg_temp.err(format($$SELECT public.platform_price_action('publish', '{"versionId":"%s"}', 'Publish broken')$$,
  (SELECT id FROM public.plan_versions WHERE plan_code = 'growth_plus' AND version_no = 2)),
  '23514', 'bank_feeds requires bank_import', 'A version that breaks a dependency cannot be published');
SELECT pg_temp.ok((pg_temp.plan('growth_plus') -> 'versions' -> 1 ->> 'status') = 'published',
  'The live version is unchanged after the refusal');

-- Platform finance drafts into review; the catalogue records history.
SELECT pg_temp.as_user('d5000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.ok((public.platform_upsert_plan('{"code":"finance_plan","name":"Finance Plan","monthlyUsdMinor":1500}', 'Finance proposal') ->> 'status') = 'review',
  'Platform finance creates plans for owner review');
SELECT pg_temp.ok((public.platform_plan_catalogue() ->> 'isOwner')::boolean = false
  AND (public.platform_plan_catalogue() ->> 'canManage')::boolean, 'Finance can manage but is not an owner');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_plan_catalogue() -> 'history') h
                           WHERE h ->> 'planCode' = 'growth_plus' AND h ->> 'action' = 'plan.created' AND h ->> 'reason' = 'Launch Growth Plus')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_plan_catalogue() -> 'history') h
               WHERE h ->> 'planCode' = 'growth_plus' AND h ->> 'action' = 'price.publish'),
  'Plan history includes creation and publication with reasons');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_plan_catalogue()$$, '42501', NULL, 'Anonymous callers cannot read the catalogue');
RESET ROLE;
SELECT pg_temp.ok(position('plan_dependency_issues' IN pg_get_functiondef('private.platform_price_action(text,jsonb,text)'::regprocedure)) > 0,
  'The publish path contains the dependency check');

BEGIN;
DROP FUNCTION IF EXISTS public.platform_upsert_plan(jsonb, text);
DROP FUNCTION IF EXISTS public.platform_plan_catalogue();
SELECT pg_temp.ok(to_regprocedure('public.platform_plan_catalogue()') IS NULL, 'The documented rollback runs');
ROLLBACK;
