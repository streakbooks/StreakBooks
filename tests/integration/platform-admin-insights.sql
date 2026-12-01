-- Platform Admin overview insights and customer management on the FULL migration replay:
-- permissions, demo exclusion, money visibility, filters and per-section access.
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
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

CREATE TEMP TABLE pick AS
SELECT (SELECT v.plan_code FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
         WHERE v.status = 'published' AND bp.pricing_source = 'price_book' ORDER BY v.plan_code LIMIT 1) AS plan_a;
ALTER TABLE pick ADD COLUMN version_a uuid, ADD COLUMN price_a uuid;
UPDATE pick SET version_a = (SELECT v.id FROM public.plan_versions v WHERE v.plan_code = pick.plan_a AND v.status = 'published'
                              ORDER BY v.version_no DESC LIMIT 1);
UPDATE pick SET price_a = (SELECT p.id FROM public.plan_prices p WHERE p.version_id = pick.version_a AND p.billing_interval = 'month' LIMIT 1);

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email, last_sign_in_at)
  SELECT ('d9000000-0000-4000-8000-0000000000' || x)::uuid, x || '@insights.test', now() - interval '1 day'
    FROM unnest(ARRAY['f1', 'f2', 'f3', 'a1', 'b1', 'c1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@insights.test';
INSERT INTO public.profiles (id, full_name, email)
  SELECT id, initcap(split_part(email, '@', 1)) || ' User', email FROM auth.users WHERE email LIKE '%@insights.test'
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email;
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d9000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d9000000-0000-4000-8000-0000000000f2', 'platform_finance'),
  ('d9000000-0000-4000-8000-0000000000f3', 'platform_support');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, industry_code, is_demo) VALUES
  ('d9000000-0000-4000-8000-00000000c00a', 'Insight Retail Co', 'GB', 'GBP', 12, 31, 'UTC', 'd9000000-0000-4000-8000-0000000000a1', 'retail', false),
  ('d9000000-0000-4000-8000-00000000c00b', 'Insight 100% Trial', 'GB', 'GBP', 12, 31, 'UTC', 'd9000000-0000-4000-8000-0000000000b1', 'education', false),
  ('d9000000-0000-4000-8000-00000000c00c', 'Insight Demo', 'GB', 'GBP', 12, 31, 'UTC', 'd9000000-0000-4000-8000-0000000000c1', 'retail', true);
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d9000000-0000-4000-8000-00000000c00a', 'd9000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('d9000000-0000-4000-8000-00000000c00b', 'd9000000-0000-4000-8000-0000000000b1', 'owner', 'active');
INSERT INTO public.company_subscriptions (company_id, plan_code, status, provider, currency, price_version_id, trial_ends_at)
SELECT c, (SELECT plan_a FROM pick), 'trialing', 'none', 'GBP', (SELECT version_a FROM pick), now() + interval '3 days'
  FROM unnest(ARRAY['d9000000-0000-4000-8000-00000000c00a', 'd9000000-0000-4000-8000-00000000c00b',
                    'd9000000-0000-4000-8000-00000000c00c']::uuid[]) c
ON CONFLICT (company_id) DO UPDATE SET plan_code = EXCLUDED.plan_code, status = 'trialing', provider = 'none',
  price_version_id = EXCLUDED.price_version_id, trial_ends_at = EXCLUDED.trial_ends_at;
-- Business A is a paid Stripe customer renewing in 5 days; business C is a demo and is ignored.
UPDATE public.company_subscriptions SET status = 'active', provider = 'stripe', provider_subscription_id = 'sub_insight_a',
  billing_interval = 'month', unit_amount_minor = 2900, current_period_end = now() + interval '5 days',
  plan_price_id = (SELECT price_a FROM pick)
 WHERE company_id = 'd9000000-0000-4000-8000-00000000c00a';
INSERT INTO public.usage_counters (company_id, period_start, metric, quantity) VALUES
  ('d9000000-0000-4000-8000-00000000c00a', date_trunc('month', now())::date, 'insight_metric', 12),
  ('d9000000-0000-4000-8000-00000000c00c', date_trunc('month', now())::date, 'insight_metric', 99);
INSERT INTO public.platform_service_cases (company_id, subject, status, opened_by)
VALUES ('d9000000-0000-4000-8000-00000000c00a', 'Bank feed stopped', 'open', 'd9000000-0000-4000-8000-0000000000f3');
SELECT set_config('linkbooks.trusted', 'off', false);

SET ROLE authenticated;
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_overview_insights()$$, '42501', NULL, 'A customer cannot read platform insights');
SELECT pg_temp.err($$SELECT public.platform_customer_directory(NULL, NULL, NULL, NULL, 0)$$, '42501', NULL,
  'A customer cannot read the organisation directory');
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.err($$SELECT public.platform_overview_insights()$$, '42501', NULL, 'Insights require MFA');

-- Owner view.
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f1', 'aal2');
CREATE TEMP TABLE owner_view AS SELECT public.platform_overview_insights() AS v;
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements((SELECT v -> 'renewals' FROM owner_view)) r
  WHERE r ->> 'companyName' = 'Insight Retail Co' AND (r ->> 'amountMinor')::int = 2900),
  'Upcoming renewals list paid businesses with amounts for billing staff');
SELECT pg_temp.ok((SELECT (v -> 'trials' ->> 'endingIn7Days')::int >= 1 FROM owner_view)
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements((SELECT v -> 'renewals' FROM owner_view)) r WHERE r ->> 'companyName' = 'Insight Demo'),
  'Trials ending soon are counted and demo companies are excluded');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements((SELECT v -> 'adoption' -> 'metrics' FROM owner_view)) m
  WHERE m ->> 'metric' = 'insight_metric' AND (m ->> 'businesses')::int = 1 AND (m ->> 'quantity')::int = 12),
  'Adoption counts only non-demo usage this month');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements((SELECT v -> 'industries' FROM owner_view)) i
  WHERE i ->> 'code' = 'retail' AND (i ->> 'businesses')::int >= 1),
  'Industry distribution is reported');
SELECT pg_temp.ok((SELECT (v -> 'alerts' ->> 'openServiceCases')::int >= 1 FROM owner_view),
  'Operational alerts include open service cases');

-- Support staff see insights without money or billing-only lists.
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.ok(NOT (public.platform_overview_insights() ->> 'billingVisible')::boolean
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_overview_insights() -> 'renewals') r
                   WHERE r ->> 'amountMinor' IS NOT NULL)
  AND public.platform_overview_insights() -> 'alerts' ->> 'pendingApprovals' IS NULL,
  'Without billing.view amounts are withheld; without approvals.view approvals are withheld');

-- Directory.
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_customer_directory('Insight', NULL, NULL, NULL, 0) ->> 'total')::int = 3,
  'The directory searches by name');
SELECT pg_temp.ok((public.platform_customer_directory('100%', NULL, NULL, NULL, 0) ->> 'total')::int = 1
  AND (public.platform_customer_directory('Insight%Co', NULL, NULL, NULL, 0) ->> 'total')::int = 0,
  'Search wildcards are matched literally');
SELECT pg_temp.ok((public.platform_customer_directory('Insight', 'demo', NULL, NULL, 0) ->> 'total')::int = 1
  AND (public.platform_customer_directory('Insight', NULL, 'retail', NULL, 0) ->> 'total')::int = 2,
  'Status and industry filters apply');
SELECT pg_temp.ok((public.platform_customer_directory('Insight Retail', NULL, NULL, NULL, 0) -> 'rows' -> 0 ->> 'members')::int = 1
  AND (public.platform_customer_directory('Insight Retail', NULL, NULL, NULL, 0) -> 'rows' -> 0 ->> 'subscriptionStatus') = 'active',
  'Rows carry team size and subscription status');
SELECT pg_temp.err($$SELECT public.platform_customer_directory(NULL, 'nonsense', NULL, NULL, 0)$$, '22023', NULL,
  'Unknown status filters are refused');

-- Profile.
CREATE TEMP TABLE owner_profile AS SELECT public.platform_customer_profile('d9000000-0000-4000-8000-00000000c00a') AS p;
SELECT pg_temp.ok((SELECT p -> 'company' ->> 'industryCode' = 'retail'
  AND p -> 'members' -> 0 ->> 'email' = 'a1@insights.test'
  AND (p -> 'subscription' ->> 'amountMinor')::int = 2900
  AND jsonb_array_length(p -> 'supportCases') = 1 FROM owner_profile),
  'An owner sees the company, team emails, subscription amount and support cases');
SELECT pg_temp.err($$SELECT public.platform_customer_profile('d9000000-0000-4000-8000-0000000000ff')$$, 'P0002', NULL,
  'An unknown business is reported as not found');
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.ok(public.platform_customer_profile('d9000000-0000-4000-8000-00000000c00a') -> 'subscription' ->> 'amountMinor' IS NULL
  AND jsonb_array_length(public.platform_customer_profile('d9000000-0000-4000-8000-00000000c00a') -> 'supportCases') = 1,
  'Support staff see support cases but not subscription amounts');
SELECT pg_temp.as_user('d9000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_customer_profile('d9000000-0000-4000-8000-00000000c00a')$$, '42501', NULL,
  'Finance staff without businesses.view cannot open customer profiles');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_overview_insights()$$, '42501', NULL, 'Anonymous callers are refused');
RESET ROLE;

BEGIN;
DROP FUNCTION public.platform_overview_insights(), public.platform_customer_directory(text, text, text, text, integer),
  public.platform_customer_profile(uuid);
SELECT pg_temp.ok(to_regprocedure('public.platform_overview_insights()') IS NULL, 'The documented rollback runs');
ROLLBACK;
