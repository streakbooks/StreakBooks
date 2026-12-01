-- Platform subscription console (list + history) on the FULL migration replay.
-- Uses the real platform_role()/session/MFA checks; nothing here writes through the console.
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
CREATE FUNCTION pg_temp.list(_search text, _status text DEFAULT NULL, _plan text DEFAULT NULL, _provider text DEFAULT NULL,
  _sort text DEFAULT 'renewal', _dir text DEFAULT 'asc', _page integer DEFAULT 0) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.platform_subscription_list(_search, _status, _plan, _provider, _sort, _dir, _page) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES
  ('d2000000-0000-4000-8000-0000000000f1', 'owner@subconsole.test'),
  ('d2000000-0000-4000-8000-0000000000f3', 'support@subconsole.test'),
  ('d2000000-0000-4000-8000-0000000000f4', 'viewer@subconsole.test'),
  ('d2000000-0000-4000-8000-0000000000a1', 'customer@subconsole.test'),
  ('d2000000-0000-4000-8000-0000000000a2', 'customer-b@subconsole.test'),
  ('d2000000-0000-4000-8000-0000000000a3', 'customer-d@subconsole.test');
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@subconsole.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d2000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d2000000-0000-4000-8000-0000000000f3', 'platform_support');
-- A custom platform role that may view subscriptions but not billing.
INSERT INTO public.platform_custom_roles (id, name, scope, permissions)
  VALUES ('d2000000-0000-4000-8000-00000000e001', 'Subscription viewer', 'platform', ARRAY['subscriptions.view']);
INSERT INTO public.platform_role_assignments (user_id, role_id)
  VALUES ('d2000000-0000-4000-8000-0000000000f4', 'd2000000-0000-4000-8000-00000000e001');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, is_demo) VALUES
  ('d2000000-0000-4000-8000-00000000c0a1', 'SubConsole Alpha', 'GB', 'GBP', 12, 31, 'UTC', 'd2000000-0000-4000-8000-0000000000a1', false),
  ('d2000000-0000-4000-8000-00000000c0b1', 'SubConsole Beta', 'IN', 'INR', 3, 31, 'UTC', 'd2000000-0000-4000-8000-0000000000a2', false),
  ('d2000000-0000-4000-8000-00000000c0d1', 'SubConsole Demo', 'GB', 'GBP', 12, 31, 'UTC', 'd2000000-0000-4000-8000-0000000000a3', true);
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d2000000-0000-4000-8000-00000000c0a1', 'd2000000-0000-4000-8000-0000000000a1', 'owner', 'active');
CREATE TEMP TABLE plan_pick AS
  SELECT (SELECT code FROM public.billing_plans ORDER BY sort_order, code LIMIT 1) AS first_plan,
         (SELECT code FROM public.billing_plans ORDER BY sort_order DESC, code DESC LIMIT 1) AS last_plan;
GRANT SELECT ON plan_pick TO authenticated;
INSERT INTO public.company_subscriptions
  (company_id, plan_code, status, billing_interval, provider, provider_subscription_id, currency, unit_amount_minor,
   started_at, trial_ends_at, current_period_end)
VALUES
  ('d2000000-0000-4000-8000-00000000c0a1', (SELECT last_plan FROM plan_pick), 'active', 'month', 'stripe', 'sub_alpha_123',
   'GBP', 3000, now() - interval '40 days', NULL, now() + interval '10 days'),
  ('d2000000-0000-4000-8000-00000000c0b1', (SELECT first_plan FROM plan_pick), 'trialing', 'year', 'none', NULL,
   'INR', NULL, now() - interval '4 days', now() + interval '3 days', NULL),
  ('d2000000-0000-4000-8000-00000000c0d1', (SELECT first_plan FROM plan_pick), 'active', 'month', 'none', NULL,
   'GBP', 1000, now(), NULL, now() + interval '1 day')
ON CONFLICT (company_id) DO UPDATE SET
  plan_code = EXCLUDED.plan_code, status = EXCLUDED.status, billing_interval = EXCLUDED.billing_interval,
  provider = EXCLUDED.provider, provider_subscription_id = EXCLUDED.provider_subscription_id,
  currency = EXCLUDED.currency, unit_amount_minor = EXCLUDED.unit_amount_minor, started_at = EXCLUDED.started_at,
  trial_ends_at = EXCLUDED.trial_ends_at, current_period_end = EXCLUDED.current_period_end;
INSERT INTO billing.payments (company_id, provider, mode, provider_payment_id, currency, amount_minor, status, paid_at, plan_code)
  VALUES ('d2000000-0000-4000-8000-00000000c0a1', 'stripe', 'test', 'pi_alpha_1', 'GBP', 3000, 'succeeded',
          now() - interval '20 days', (SELECT last_plan FROM plan_pick));
INSERT INTO billing.subscription_events (company_id, event_type, from_status, to_status, source, details)
  VALUES ('d2000000-0000-4000-8000-00000000c0a1', 'status_changed', 'trialing', 'active', 'platform',
          '{"reason":"Converted after onboarding call"}');
INSERT INTO public.billing_events (company_id, provider, event_id, event_type)
  VALUES ('d2000000-0000-4000-8000-00000000c0a1', 'stripe', 'evt_alpha_1', 'invoice.paid');
SELECT set_config('linkbooks.trusted', 'off', false);

SET ROLE authenticated;

-- Access control.
SELECT pg_temp.as_user('d2000000-0000-4000-8000-0000000000a1', 'aal2', 'e2000000-0000-4000-8000-0000000000a1');
SELECT pg_temp.err($$SELECT pg_temp.list('')$$, '42501', NULL, 'A customer owner cannot list platform subscriptions');
SELECT pg_temp.err($$SELECT public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1')$$, '42501', NULL,
  'A customer owner cannot read platform subscription history, even for their own company');
SELECT pg_temp.as_user('d2000000-0000-4000-8000-0000000000f3', 'aal2', 'e2000000-0000-4000-8000-0000000000f3');
SELECT pg_temp.err($$SELECT pg_temp.list('')$$, '42501', NULL, 'Platform support has no subscriptions.view');
SELECT pg_temp.as_user('d2000000-0000-4000-8000-0000000000f1', 'aal1', 'e2000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.err($$SELECT pg_temp.list('')$$, '42501', NULL, 'The subscription list requires MFA');

-- Platform owner with MFA.
SELECT pg_temp.as_user('d2000000-0000-4000-8000-0000000000f1', 'aal2', 'e2000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.ok((pg_temp.list('subconsole') ->> 'total')::int = 2, 'Demo companies are excluded from the list');
SELECT pg_temp.ok((pg_temp.list('subconsole') -> 'statusCounts' ->> 'active')::int = 1
  AND (pg_temp.list('subconsole') -> 'statusCounts' ->> 'trialing')::int = 1, 'Status counts follow the search');
SELECT pg_temp.ok((pg_temp.list('subconsole', 'trialing') -> 'rows' -> 0 ->> 'companyName') = 'SubConsole Beta'
  AND (pg_temp.list('subconsole', 'trialing') ->> 'total')::int = 1, 'Status filter');
SELECT pg_temp.ok((pg_temp.list('subconsole', NULL, NULL, 'stripe') -> 'rows' -> 0 ->> 'companyName') = 'SubConsole Alpha',
  'Provider filter');
SELECT pg_temp.ok((pg_temp.list('subconsole', NULL, (SELECT first_plan FROM plan_pick)) ->> 'total')::int
  = CASE WHEN (SELECT first_plan = last_plan FROM plan_pick) THEN 2 ELSE 1 END, 'Plan filter');
SELECT pg_temp.ok((pg_temp.list('sub_alpha') -> 'rows' -> 0 ->> 'companyId') = 'd2000000-0000-4000-8000-00000000c0a1',
  'Search matches the provider subscription reference');
SELECT pg_temp.ok((pg_temp.list('d2000000-0000-4000-8000-00000000c0b1') ->> 'total')::int = 1, 'Search matches an exact company id');
SELECT pg_temp.ok((pg_temp.list('%') ->> 'total')::int = 0, 'Search text is literal, not a LIKE pattern');
SELECT pg_temp.ok((pg_temp.list('subconsole', NULL, NULL, NULL, 'renewal', 'asc') -> 'rows' -> 0 ->> 'companyName') = 'SubConsole Beta',
  'Renewal sort uses the trial end for trials (3 days) before a paid renewal (10 days)');
SELECT pg_temp.ok((pg_temp.list('subconsole', NULL, NULL, NULL, 'company', 'desc') -> 'rows' -> 0 ->> 'companyName') = 'SubConsole Beta'
  AND (pg_temp.list('subconsole', NULL, NULL, NULL, 'company', 'asc') -> 'rows' -> 0 ->> 'companyName') = 'SubConsole Alpha',
  'Company sort in both directions');
SELECT pg_temp.ok((pg_temp.list('subconsole', NULL, NULL, NULL, 'value', 'desc') -> 'rows' -> 0 ->> 'unitAmountMinor')::int = 3000,
  'Value sort places the priced subscription first when descending');
SELECT pg_temp.ok(jsonb_array_length(pg_temp.list('subconsole', NULL, NULL, NULL, 'renewal', 'asc', 1) -> 'rows') = 0
  AND (pg_temp.list('subconsole', NULL, NULL, NULL, 'renewal', 'asc', 1) ->> 'total')::int = 2, 'Pagination keeps the total');
SELECT pg_temp.ok((SELECT r ->> 'lastPaymentStatus' = 'succeeded' AND r ->> 'providerSubscriptionId' = 'sub_alpha_123'
  AND (r ->> 'renewsAt') IS NOT NULL FROM jsonb_array_elements(pg_temp.list('alpha') -> 'rows') r),
  'A row carries renewal, reference and last payment');
SELECT pg_temp.err($$SELECT pg_temp.list('', NULL, NULL, NULL, 'created_at; drop table x', 'asc')$$, '22023', 'Invalid sort', 'Unknown sort keys are refused');
SELECT pg_temp.err($$SELECT pg_temp.list('', 'bogus')$$, '22023', 'Invalid status filter', 'Unknown statuses are refused');
SELECT pg_temp.err($$SELECT pg_temp.list('', NULL, NULL, 'paypal')$$, '22023', 'Invalid provider filter', 'Unknown providers are refused');
SELECT pg_temp.err($$SELECT pg_temp.list('', NULL, NULL, NULL, 'renewal', 'asc', -1)$$, '22023', 'Invalid list options', 'Negative pages are refused');

SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'events') e
  WHERE e ->> 'reason' = 'Converted after onboarding call' AND e ->> 'source' = 'platform' AND e ->> 'toStatus' = 'active'),
  'History shows lifecycle events with their reason');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0b1') -> 'events') e
  WHERE e ->> 'reason' = 'Converted after onboarding call'), 'Events are scoped to the requested company');
SELECT pg_temp.ok((public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') ->> 'billingVisible')::boolean
  AND jsonb_array_length(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'payments') = 1
  AND jsonb_array_length(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'providerEvents') = 1,
  'Billing staff see payments and provider events');
SELECT pg_temp.ok(jsonb_array_length(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'activePlans')
  = (SELECT count(*) FROM public.billing_plans WHERE is_active), 'History lists the active plan catalogue for grants');
SELECT pg_temp.ok(jsonb_array_length(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0b1') -> 'payments') = 0,
  'History is scoped to the requested company');
SELECT pg_temp.err($$SELECT public.platform_subscription_history('d2000000-0000-4000-8000-0000000fffff')$$, 'P0002', 'Unknown company',
  'Unknown companies are reported, not returned empty');

-- subscriptions.view without billing.view: list and lifecycle, no money.
SELECT pg_temp.as_user('d2000000-0000-4000-8000-0000000000f4', 'aal2', 'e2000000-0000-4000-8000-0000000000f4');
SELECT pg_temp.ok((pg_temp.list('subconsole') ->> 'total')::int = 2, 'A custom subscriptions.view role can list');
SELECT pg_temp.ok(NOT (public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') ->> 'billingVisible')::boolean
  AND public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'payments' = 'null'::jsonb
  AND public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'invoices' = 'null'::jsonb
  AND jsonb_array_length(public.platform_subscription_history('d2000000-0000-4000-8000-00000000c0a1') -> 'events') >= 1,
  'Without billing.view, payments and invoices are withheld rather than shown as empty');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_subscription_list()$$, '42501', NULL, 'Anonymous callers cannot execute the list');
RESET ROLE;
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.platform_subscription_history(uuid)', 'EXECUTE'),
  'History is not executable by anon');
SELECT pg_temp.ok((SELECT provolatile = 's' AND prosecdef FROM pg_proc WHERE oid = 'public.platform_subscription_list(text,text,text,text,text,text,integer)'::regprocedure),
  'The list is a STABLE (read-only) security-definer function');

-- The documented rollback runs cleanly (inside a transaction that is then undone).
BEGIN;
DROP FUNCTION IF EXISTS public.platform_subscription_history(uuid);
DROP FUNCTION IF EXISTS public.platform_subscription_list(text, text, text, text, text, text, integer);
SELECT pg_temp.ok(to_regprocedure('public.platform_subscription_list(text,text,text,text,text,text,integer)') IS NULL,
  'The documented rollback removes the list function');
ROLLBACK;
SELECT pg_temp.ok(to_regprocedure('public.platform_subscription_list(text,text,text,text,text,text,integer)') IS NOT NULL,
  'Rollback test leaves the replayed schema intact');
