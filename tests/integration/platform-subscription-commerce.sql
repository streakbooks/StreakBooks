-- Platform subscription commerce (cancel, withdraw, trial plan change) on the FULL migration replay.
-- Provider calls are server code; here the service-role confirmation is simulated as the superuser,
-- exactly as billing_confirm_provider_cancellation is called after Stripe or Razorpay accept.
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

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d3000000-0000-4000-8000-0000000000' || x)::uuid, x || '@commerce.test'
    FROM unnest(ARRAY['f1', 'f2', 'f3', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@commerce.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d3000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d3000000-0000-4000-8000-0000000000f2', 'platform_finance'),
  ('d3000000-0000-4000-8000-0000000000f3', 'platform_support');
-- T: no-card trial; U: second no-card trial for plan changes; S: Stripe; R: Razorpay;
-- N: Razorpay the provider has not confirmed yet.
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by)
SELECT ('d3000000-0000-4000-8000-00000000c0' || k)::uuid, 'Commerce ' || k, 'GB', 'GBP', 12, 31, 'UTC',
       ('d3000000-0000-4000-8000-0000000000' || u)::uuid
  FROM (VALUES ('01', 'a1'), ('02', 'a2'), ('03', 'a3'), ('04', 'a4'), ('05', 'a5')) v(k, u);
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d3000000-0000-4000-8000-00000000c001', 'd3000000-0000-4000-8000-0000000000a1', 'owner', 'active');
-- A plan on sale in GB, monthly and yearly where offered.
CREATE TEMP TABLE sale AS
  SELECT v.plan_code, p.billing_interval, p.id AS price_id, p.amount_minor, p.currency::text AS currency
    FROM public.plan_versions v
    JOIN public.billing_plans bp ON bp.code = v.plan_code AND bp.is_active AND bp.pricing_source = 'price_book'
    CROSS JOIN LATERAL billing.country_price_rows(v.id, 'GB') p
   WHERE v.status = 'published' AND v.visibility = 'live' AND v.price_book AND p.archived_at IS NULL
     AND v.version_no = (SELECT max(v2.version_no) FROM public.plan_versions v2
                          WHERE v2.plan_code = v.plan_code AND v2.status = 'published' AND v2.visibility = 'live' AND v2.price_book);
GRANT SELECT ON sale TO authenticated;
SELECT pg_temp.ok((SELECT count(DISTINCT plan_code) FROM sale) >= 2, 'The replayed price book has at least two plans on sale in GB');
CREATE TEMP TABLE pick AS
  SELECT (SELECT plan_code FROM sale ORDER BY plan_code LIMIT 1) AS from_plan,
         (SELECT plan_code FROM sale WHERE plan_code <> (SELECT plan_code FROM sale ORDER BY plan_code LIMIT 1)
           ORDER BY plan_code LIMIT 1) AS to_plan,
         (SELECT code FROM public.billing_plans WHERE is_active AND pricing_source = 'legacy' ORDER BY code LIMIT 1) AS legacy_plan;
GRANT SELECT ON pick TO authenticated;
INSERT INTO public.company_subscriptions (company_id, plan_code, status, billing_interval, provider, provider_subscription_id,
  currency, trial_started_at, trial_ends_at, current_period_end, started_at, plan_price_id)
SELECT ('d3000000-0000-4000-8000-00000000c0' || k)::uuid, (SELECT from_plan FROM pick), st,
       (SELECT billing_interval FROM sale WHERE plan_code = (SELECT from_plan FROM pick) ORDER BY billing_interval LIMIT 1),
       pr, ref, 'GBP',
       now() - interval '3 days', CASE WHEN st = 'trialing' THEN now() + interval '11 days' END,
       CASE WHEN st = 'active' THEN now() + interval '20 days' END, now() - interval '3 days',
       (SELECT price_id FROM sale WHERE plan_code = (SELECT from_plan FROM pick) ORDER BY billing_interval LIMIT 1)
  FROM (VALUES ('01', 'trialing', 'none', NULL), ('02', 'trialing', 'none', NULL), ('03', 'active', 'stripe', 'sub_s'),
               ('04', 'active', 'razorpay', 'sub_r'), ('05', 'active', 'razorpay', NULL)) v(k, st, pr, ref)
ON CONFLICT (company_id) DO UPDATE SET plan_code = EXCLUDED.plan_code, status = EXCLUDED.status,
  billing_interval = EXCLUDED.billing_interval, provider = EXCLUDED.provider,
  provider_subscription_id = EXCLUDED.provider_subscription_id, currency = EXCLUDED.currency,
  trial_started_at = EXCLUDED.trial_started_at, trial_ends_at = EXCLUDED.trial_ends_at,
  current_period_end = EXCLUDED.current_period_end, started_at = EXCLUDED.started_at, cancel_at_period_end = false,
  plan_price_id = EXCLUDED.plan_price_id;
SELECT set_config('linkbooks.trusted', 'off', false);

SET ROLE authenticated;
-- Who may act.
SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'now', 'Owner tries')$$,
  '42501', NULL, 'A customer owner cannot use the platform cancellation');
SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'now', 'Support tries')$$,
  '42501', NULL, 'Platform support has no billing.manage');
SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.err($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', 'x', 'month', 'No MFA')$$,
  '42501', NULL, 'Plan changes require MFA');

SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'now', ' x ')$$,
  '22023', 'reason', 'A reason is required');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'tomorrow', 'Bad timing')$$,
  '22023', NULL, 'Unknown timings are refused');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c004', 'now', 'Immediate')$$,
  'P0001', 'period end', 'Provider subscriptions cannot be cancelled immediately');
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c005', 'period_end', 'Unconfirmed')$$,
  'P0001', 'not confirmed', 'An unconfirmed provider subscription cannot be cancelled');

-- No-card trial: scheduled at period end, then withdrawn.
SELECT pg_temp.ok((public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'period_end', 'Customer asked by phone') ->> 'status') = 'scheduled',
  'A no-card cancellation is scheduled');
RESET ROLE;
SELECT pg_temp.ok((SELECT cancel_at_period_end FROM public.company_subscriptions WHERE company_id = 'd3000000-0000-4000-8000-00000000c001'),
  'The subscription is marked to cancel at period end');
SELECT pg_temp.ok((SELECT effective_at > now() + interval '10 days' AND requested_by = 'd3000000-0000-4000-8000-0000000000f1'
                     AND reason_text = 'Platform: Customer asked by phone'
                     FROM billing.cancellation_requests WHERE company_id = 'd3000000-0000-4000-8000-00000000c001' AND status = 'scheduled'),
  'The request records the staff member, the reason and the trial end');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM billing.subscription_events WHERE company_id = 'd3000000-0000-4000-8000-00000000c001'
                     AND event_type = 'cancellation_scheduled' AND source = 'platform' AND details ->> 'reason' = 'Customer asked by phone'),
  'A platform-sourced lifecycle event is recorded');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.platform_audit WHERE action = 'subscription.cancel_requested'
                     AND entity_id = 'd3000000-0000-4000-8000-00000000c001' AND reason = 'Customer asked by phone'),
  'The platform audit log records the action');
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'now', 'Again')$$,
  'P0001', 'already scheduled', 'A second cancellation is refused');
SELECT pg_temp.ok((public.platform_reverse_cancellation('d3000000-0000-4000-8000-00000000c001', 'Customer stays') ->> 'status') = 'reversed',
  'Staff withdraw a no-card cancellation');
RESET ROLE;
SELECT pg_temp.ok(NOT (SELECT cancel_at_period_end FROM public.company_subscriptions WHERE company_id = 'd3000000-0000-4000-8000-00000000c001'),
  'The subscription continues after withdrawal');
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.platform_reverse_cancellation('d3000000-0000-4000-8000-00000000c001', 'Nothing to withdraw')$$,
  'P0001', 'No cancellation', 'Withdrawing without a scheduled cancellation is refused');

-- Stripe: pending until the provider confirms; nothing changes before that.
SELECT pg_temp.ok((public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c003', 'period_end', 'Stripe customer request') ->> 'status') = 'pending_provider',
  'A Stripe cancellation waits for the provider');
RESET ROLE;
SELECT pg_temp.ok(NOT (SELECT cancel_at_period_end FROM public.company_subscriptions WHERE company_id = 'd3000000-0000-4000-8000-00000000c003'),
  'Access is unchanged until Stripe confirms');
SELECT public.billing_confirm_provider_cancellation(
  (SELECT id FROM billing.cancellation_requests WHERE company_id = 'd3000000-0000-4000-8000-00000000c003' AND status = 'pending_provider'),
  true, now() + interval '20 days', NULL);
SELECT pg_temp.ok((SELECT cancel_at_period_end FROM public.company_subscriptions WHERE company_id = 'd3000000-0000-4000-8000-00000000c003'),
  'After the provider confirms, the subscription is scheduled to end');
SET ROLE authenticated;
SELECT pg_temp.ok((public.platform_reverse_cancellation('d3000000-0000-4000-8000-00000000c003', 'Keep Stripe customer') ->> 'status') = 'needs_provider',
  'Withdrawing a Stripe cancellation is handed to the provider first');

-- Razorpay: final.
SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.ok((public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c004', 'period_end', 'Razorpay customer request') ->> 'reversible')::boolean = false,
  'Platform finance can cancel; Razorpay cancellations are marked irreversible');
RESET ROLE;
SELECT public.billing_confirm_provider_cancellation(
  (SELECT id FROM billing.cancellation_requests WHERE company_id = 'd3000000-0000-4000-8000-00000000c004' AND status = 'pending_provider'),
  true, now() + interval '20 days', NULL);
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.platform_reverse_cancellation('d3000000-0000-4000-8000-00000000c004', 'Undo Razorpay')$$,
  'P0001', 'cannot undo', 'A Razorpay cancellation cannot be withdrawn');

-- Trial plan changes.
SELECT pg_temp.as_user('d3000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', (SELECT to_plan FROM pick),
  (SELECT billing_interval FROM sale WHERE plan_code = (SELECT to_plan FROM pick) ORDER BY billing_interval LIMIT 1), 'Sales-assisted trial') ->> 'planCode')
  = (SELECT to_plan FROM pick), 'Staff move a no-card trial to another plan on sale');
RESET ROLE;
SELECT pg_temp.ok((SELECT s.plan_code = (SELECT to_plan FROM pick) AND s.status = 'trialing'
                     AND s.plan_price_id = sl.price_id AND s.unit_amount_minor = sl.amount_minor AND s.currency::text = sl.currency
                     FROM public.company_subscriptions s
                     JOIN sale sl ON sl.plan_code = s.plan_code AND sl.billing_interval = s.billing_interval
                    WHERE s.company_id = 'd3000000-0000-4000-8000-00000000c002'),
  'The price snapshot comes from the published price book');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM billing.subscription_events WHERE company_id = 'd3000000-0000-4000-8000-00000000c002'
                     AND source = 'platform' AND details ->> 'reason' = 'Sales-assisted trial'),
  'The plan change is a platform lifecycle event');
CREATE TEMP TABLE u_now AS SELECT plan_code, billing_interval FROM public.company_subscriptions
 WHERE company_id = 'd3000000-0000-4000-8000-00000000c002';
GRANT SELECT ON u_now TO authenticated;
SET ROLE authenticated;
SELECT pg_temp.err(format($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c003', %L, 'month', 'Card customer')$$, (SELECT to_plan FROM pick)),
  'P0001', 'customer-authorised', 'Card subscriptions cannot change plan here');
SELECT pg_temp.err(format($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', %L, 'month', 'Legacy')$$, (SELECT legacy_plan FROM pick)),
  'P0001', 'not on sale', 'Plans that are not on sale are refused');
SELECT pg_temp.err($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', 'standard', 'week', 'Bad period')$$,
  '22023', NULL, 'Unknown billing periods are refused');
SELECT pg_temp.err(format($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', %L, %L, 'Same')$$,
  (SELECT plan_code FROM u_now), (SELECT billing_interval FROM u_now)),
  'P0001', 'already the current plan', 'An unchanged plan is refused');

-- Immediate no-card cancellation ends it now; the trial cannot then change plan.
SELECT pg_temp.ok((public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c002', 'now', 'Duplicate organisation') ->> 'status') = 'effective',
  'A no-card subscription can end immediately');
RESET ROLE;
SELECT pg_temp.ok((SELECT status FROM public.company_subscriptions WHERE company_id = 'd3000000-0000-4000-8000-00000000c002') = 'cancelled',
  'The subscription is cancelled');
SET ROLE authenticated;
SELECT pg_temp.err(format($$SELECT public.platform_change_trial_plan('d3000000-0000-4000-8000-00000000c002', %L, 'month', 'After cancel')$$, (SELECT from_plan FROM pick)),
  'P0001', 'Only a no-card trial', 'A cancelled subscription cannot change plan here');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_cancel_subscription('d3000000-0000-4000-8000-00000000c001', 'now', 'Anon')$$,
  '42501', NULL, 'Anonymous callers cannot execute the cancellation');
RESET ROLE;
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.platform_change_trial_plan(uuid,text,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.platform_reverse_cancellation(uuid,text)', 'EXECUTE'),
  'The other commerce functions are not executable by anon');

BEGIN;
DROP FUNCTION IF EXISTS public.platform_change_trial_plan(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.platform_reverse_cancellation(uuid, text);
DROP FUNCTION IF EXISTS public.platform_cancel_subscription(uuid, text, text);
SELECT pg_temp.ok(to_regprocedure('public.platform_cancel_subscription(uuid,text,text)') IS NULL, 'The documented rollback runs');
ROLLBACK;
