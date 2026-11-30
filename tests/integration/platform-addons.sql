-- Add-ons on the FULL migration replay: catalogue rules, assignment rules and their effect on the
-- single entitlement evaluator (public.winning_entitlements).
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

-- Plans and features chosen from the replayed catalogue.
CREATE TEMP TABLE pick AS
WITH pub AS (
  SELECT DISTINCT ON (v.plan_code) v.plan_code, v.id
    FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
   WHERE v.status = 'published' AND bp.pricing_source = 'price_book' ORDER BY v.plan_code, v.version_no DESC)
SELECT (SELECT plan_code FROM pub ORDER BY plan_code LIMIT 1) AS plan_a,
       (SELECT id FROM pub ORDER BY plan_code LIMIT 1) AS version_a,
       (SELECT plan_code FROM pub ORDER BY plan_code OFFSET 1 LIMIT 1) AS plan_b,
       (SELECT id FROM pub ORDER BY plan_code OFFSET 1 LIMIT 1) AS version_b;
ALTER TABLE pick ADD COLUMN unlock text, ADD COLUMN metered text, ADD COLUMN metered_limit bigint;
UPDATE pick SET unlock = (
  SELECT f.key FROM public.billing_features f
   WHERE NOT coalesce((SELECT l.enabled FROM public.plan_version_limits l WHERE l.version_id = pick.version_a AND l.feature_key = f.key), f.default_enabled)
     AND NOT EXISTS (SELECT 1 FROM public.feature_dependencies d WHERE d.feature_key = f.key AND d.kind = 'requires')
     AND NOT EXISTS (SELECT 1 FROM public.feature_rollouts r WHERE r.feature_key = f.key)
   ORDER BY f.key LIMIT 1);
UPDATE pick SET (metered, metered_limit) = (
  SELECT l.feature_key, l.limit_value FROM public.plan_version_limits l
   WHERE l.version_id = pick.version_a AND l.enabled AND l.limit_value IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.feature_rollouts r WHERE r.feature_key = l.feature_key)
   ORDER BY l.feature_key LIMIT 1);
GRANT SELECT ON pick TO authenticated;
SELECT pg_temp.ok((SELECT plan_a IS NOT NULL AND plan_b IS NOT NULL AND unlock IS NOT NULL AND metered IS NOT NULL FROM pick),
  'The replay provides two published plans, a feature to unlock and a metered feature');

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d6000000-0000-4000-8000-0000000000' || x)::uuid, x || '@addons.test'
    FROM unnest(ARRAY['f1', 'f3', 'a1', 'b1', 'c1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@addons.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d6000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d6000000-0000-4000-8000-0000000000f3', 'platform_support');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, industry_code) VALUES
  ('d6000000-0000-4000-8000-00000000c00a', 'Addon A', 'GB', 'GBP', 12, 31, 'UTC', 'd6000000-0000-4000-8000-0000000000a1', 'general_business'),
  ('d6000000-0000-4000-8000-00000000c00b', 'Addon B', 'GB', 'GBP', 12, 31, 'UTC', 'd6000000-0000-4000-8000-0000000000b1', 'education'),
  ('d6000000-0000-4000-8000-00000000c00c', 'Addon C', 'GB', 'GBP', 12, 31, 'UTC', 'd6000000-0000-4000-8000-0000000000c1', 'general_business');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d6000000-0000-4000-8000-00000000c00a', 'd6000000-0000-4000-8000-0000000000a1', 'owner', 'active');
INSERT INTO public.company_subscriptions (company_id, plan_code, status, provider, currency, price_version_id, trial_ends_at)
SELECT c, p, 'trialing', 'none', 'GBP', v, now() + interval '10 days'
  FROM (VALUES ('d6000000-0000-4000-8000-00000000c00a'::uuid, (SELECT plan_a FROM pick), (SELECT version_a FROM pick)),
               ('d6000000-0000-4000-8000-00000000c00b'::uuid, (SELECT plan_a FROM pick), (SELECT version_a FROM pick)),
               ('d6000000-0000-4000-8000-00000000c00c'::uuid, (SELECT plan_b FROM pick), (SELECT version_b FROM pick))) x(c, p, v)
ON CONFLICT (company_id) DO UPDATE SET plan_code = EXCLUDED.plan_code, status = EXCLUDED.status, provider = 'none',
  price_version_id = EXCLUDED.price_version_id, trial_ends_at = EXCLUDED.trial_ends_at;
-- Education excludes the unlockable feature.
INSERT INTO public.industry_features (industry_code, feature_key, eligible) SELECT 'education', unlock, false FROM pick;
SELECT set_config('linkbooks.trusted', 'off', false);

SELECT pg_temp.ok(existing.n = 6 AND existing.drafts = 6,
  'Existing catalogue add-ons become drafts (nothing is sold or granted until mapped)')
  FROM (SELECT count(*) n, count(*) FILTER (WHERE status = 'draft') drafts FROM public.billing_addons) existing;
SELECT pg_temp.ok(NOT (pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT unlock FROM pick)) ->> 'allowed')::boolean,
  'Before any add-on the feature is not available to business A');

SET ROLE authenticated;
SELECT pg_temp.as_user('d6000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_upsert_addon('{"code":"x","name":"X","monthlyAmountMinor":1}', NULL, 'Customer')$$,
  '42501', NULL, 'A customer cannot manage add-ons');
SELECT pg_temp.as_user('d6000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_addon_catalogue()$$, '42501', NULL, 'Platform support cannot read the add-on catalogue');

SELECT pg_temp.as_user('d6000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_upsert_addon('{"code":"empty_pack","name":"Empty","monthlyAmountMinor":500,"status":"active"}', NULL, 'Empty')$$,
  '23514', 'at least one feature', 'An active add-on must unlock a feature');
SELECT pg_temp.err($$SELECT public.platform_upsert_addon('{"code":"bad_pack","name":"Bad","monthlyAmountMinor":500,"features":[{"featureKey":"nope"}]}', NULL, 'Bad')$$,
  '22023', 'Unknown feature', 'Unknown features are refused');
SELECT pg_temp.err($$SELECT public.platform_upsert_addon('{"code":"bad_pack","name":"Bad","monthlyAmountMinor":500,"compatiblePlans":["no_plan"]}', NULL, 'Bad')$$,
  '22023', 'Unknown compatible plan', 'Unknown plans are refused');
SELECT pg_temp.ok((public.platform_upsert_addon(jsonb_build_object('code', 'growth_pack', 'name', 'Growth pack',
  'description', 'Unlocks a feature and raises a limit', 'status', 'active', 'currency', 'USD', 'monthlyAmountMinor', 900,
  'yearlyAmountMinor', 9000, 'unitLabel', 'pack', 'maxQuantity', 3, 'compatiblePlans', jsonb_build_array((SELECT plan_a FROM pick)),
  'features', jsonb_build_array(jsonb_build_object('featureKey', (SELECT unlock FROM pick)),
                                jsonb_build_object('featureKey', (SELECT metered FROM pick), 'limitIncrement', 5))),
  NULL, 'Launch growth pack') ->> 'version')::int = 1, 'A platform owner creates an active add-on with features and limits');
SELECT pg_temp.err($$SELECT public.platform_upsert_addon('{"code":"growth_pack","name":"Growth pack","monthlyAmountMinor":900}', 7, 'Stale')$$,
  '40001', NULL, 'Stale add-on edits are refused');
SELECT pg_temp.ok((public.platform_upsert_addon(jsonb_build_object('code', 'retail_pack', 'name', 'Retail pack', 'status', 'active',
  'monthlyAmountMinor', 500, 'eligibleIndustries', '["retail"]'::jsonb,
  'features', jsonb_build_array(jsonb_build_object('featureKey', (SELECT unlock FROM pick)))), NULL, 'Retail only') ->> 'code') = 'retail_pack',
  'An industry-restricted add-on can be created');

-- Assignment rules.
SELECT pg_temp.err($$SELECT public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00a', 'growth_pack', 4, NULL, NULL, 'Too many')$$,
  '22023', 'Quantity', 'Quantity above the maximum is refused');
SELECT pg_temp.err($$SELECT public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00c', 'growth_pack', 1, NULL, NULL, 'Wrong plan')$$,
  '23514', 'not available on the business''s plan', 'An add-on is refused on an incompatible plan');
SELECT pg_temp.err($$SELECT public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00a', 'retail_pack', 1, NULL, NULL, 'Wrong industry')$$,
  '23514', 'industry', 'An add-on is refused outside its eligible industries');
SELECT pg_temp.err($$SELECT public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00a', 'empty_pack', 1, NULL, NULL, 'Draft')$$,
  'P0002', NULL, 'A missing add-on cannot be assigned');
SELECT pg_temp.ok((public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00a', 'growth_pack', 2, NULL, NULL, 'Sales-assisted purchase') ->> 'quantity')::int = 2,
  'A platform owner assigns the add-on to business A');
SELECT pg_temp.err($$SELECT public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00a', 'growth_pack', 1, NULL, NULL, 'Twice')$$,
  '23505', 'already has this add-on', 'A second active assignment is refused');

-- Effect on the single evaluator.
SELECT pg_temp.ok((pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT unlock FROM pick)) ->> 'allowed')::boolean
  AND (pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT unlock FROM pick)) ->> 'source') = 'addon',
  'The add-on unlocks its feature through the evaluator');
SELECT pg_temp.ok((pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT metered FROM pick)) ->> 'limit')::bigint
  = (SELECT metered_limit + 10 FROM pick), 'Limit increments add to the plan limit (2 packs x 5)');
RESET ROLE;
CREATE TEMP TABLE a_assign AS SELECT id FROM billing.company_addons
 WHERE company_id = 'd6000000-0000-4000-8000-00000000c00a' AND addon_code = 'growth_pack' AND status = 'active';
GRANT SELECT ON a_assign TO authenticated;
SET ROLE authenticated;
SELECT pg_temp.ok((public.platform_update_addon_assignment((SELECT id FROM a_assign), 3, NULL, 'Bought a third pack') ->> 'quantity')::int = 3,
  'Quantity can change');
SELECT pg_temp.ok((pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT metered FROM pick)) ->> 'limit')::bigint
  = (SELECT metered_limit + 15 FROM pick), 'The evaluator follows the new quantity');

-- Industry still wins over an add-on.
SELECT pg_temp.ok((public.platform_assign_addon('d6000000-0000-4000-8000-00000000c00b', 'growth_pack', 1, NULL, NULL, 'School purchase') ->> 'quantity')::int = 1,
  'An unrestricted add-on can be assigned to an education business');
SELECT pg_temp.ok(NOT (pg_temp.decision('d6000000-0000-4000-8000-00000000c00b', (SELECT unlock FROM pick)) ->> 'allowed')::boolean
  AND (pg_temp.decision('d6000000-0000-4000-8000-00000000c00b', (SELECT unlock FROM pick)) ->> 'source') = 'industry',
  'An industry exclusion still overrides the add-on');

-- Customers read their own add-ons only.
SELECT pg_temp.as_user('d6000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.ok(jsonb_array_length(public.billing_company_addons('d6000000-0000-4000-8000-00000000c00a')) = 1,
  'A business member sees its add-ons');
SELECT pg_temp.err($$SELECT public.billing_company_addons('d6000000-0000-4000-8000-00000000c00b')$$, '42501', NULL,
  'A member cannot read another business''s add-ons');
SELECT pg_temp.err($$SELECT public.platform_cancel_addon_assignment((SELECT id FROM a_assign), 'Customer cancel')$$,
  '42501', NULL, 'A customer cannot cancel through the platform function');

-- Expiry and cancellation remove access.
RESET ROLE;
SELECT set_config('request.jwt.claims', '', false);
UPDATE billing.company_addons SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 second'
 WHERE company_id = 'd6000000-0000-4000-8000-00000000c00b';
SELECT pg_temp.ok(pg_temp.decision('d6000000-0000-4000-8000-00000000c00b', (SELECT unlock FROM pick)) ->> 'source' = 'industry'
  AND NOT EXISTS (SELECT 1 FROM jsonb_each(public.winning_entitlements('d6000000-0000-4000-8000-00000000c00b', NULL)) e WHERE e.value ->> 'source' = 'addon'),
  'An expired add-on grants nothing');
SET ROLE authenticated;
SELECT pg_temp.as_user('d6000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_cancel_addon_assignment((SELECT id FROM a_assign), 'Customer downgraded') ->> 'status') = 'cancelled',
  'Staff cancel the assignment');
SELECT pg_temp.ok(NOT (pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT unlock FROM pick)) ->> 'allowed')::boolean
  AND (pg_temp.decision('d6000000-0000-4000-8000-00000000c00a', (SELECT metered FROM pick)) ->> 'limit')::bigint = (SELECT metered_limit FROM pick),
  'Cancelling restores the plan''s access and limit');
SELECT pg_temp.ok(jsonb_array_length(public.platform_company_addons('d6000000-0000-4000-8000-00000000c00a') -> 'assignments') = 1
  AND (public.platform_company_addons('d6000000-0000-4000-8000-00000000c00a') -> 'assignments' -> 0 ->> 'status') = 'cancelled',
  'The assignment history keeps the cancelled add-on');
SELECT pg_temp.ok(jsonb_array_length(public.platform_addon_catalogue() -> 'features') > 0
  AND public.platform_addon_catalogue() -> 'currencies' ? 'USD'
  AND jsonb_array_length(public.platform_addon_catalogue() -> 'plans') > 0,
  'The catalogue returns the features, plans and currencies the form offers');
SELECT pg_temp.ok((public.platform_company_addons('d6000000-0000-4000-8000-00000000c00b') -> 'business' ->> 'industryCode') = 'education'
  AND jsonb_array_length(public.platform_company_addons('d6000000-0000-4000-8000-00000000c00b') -> 'available') = 2,
  'The subscription view returns the business plan, industry and add-ons on sale');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_addon_catalogue() -> 'history') h
  WHERE h ->> 'action' = 'addon.assigned' AND h ->> 'reason' = 'Sales-assisted purchase'),
  'Assignments are audited with their reason');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_addon_catalogue()$$, '42501', NULL, 'Anonymous callers cannot read add-ons');
RESET ROLE;
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'billing.company_addons', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'billing.company_addons', 'INSERT'),
  'App users cannot read or write assignments directly');

BEGIN;
DROP FUNCTION public.billing_company_addons(uuid), public.platform_company_addons(uuid),
  public.platform_cancel_addon_assignment(uuid, text), public.platform_update_addon_assignment(uuid, integer, timestamptz, text),
  public.platform_assign_addon(uuid, text, integer, timestamptz, timestamptz, text),
  public.platform_upsert_addon(jsonb, integer, text), public.platform_addon_catalogue();
SELECT pg_temp.ok(to_regprocedure('public.platform_addon_catalogue()') IS NULL, 'The documented function rollback runs');
ROLLBACK;
