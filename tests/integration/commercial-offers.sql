-- Customer-authorised commercial offers on the FULL migration replay: staff preparation rules,
-- customer review and decision, and completion only from provider-confirmed subscription state.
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
WITH pub AS (
  SELECT DISTINCT ON (v.plan_code) v.plan_code, v.id
    FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
   WHERE v.status = 'published' AND v.visibility = 'live' AND v.price_book AND bp.is_active
     AND bp.pricing_source = 'price_book'
     AND EXISTS (SELECT 1 FROM billing.country_price_rows(v.id, 'GB') p WHERE p.billing_interval = 'month' AND p.archived_at IS NULL)
   ORDER BY v.plan_code, v.version_no DESC)
SELECT (SELECT plan_code FROM pub ORDER BY plan_code LIMIT 1) AS plan_a,
       (SELECT id FROM pub ORDER BY plan_code LIMIT 1) AS version_a,
       (SELECT plan_code FROM pub ORDER BY plan_code OFFSET 1 LIMIT 1) AS plan_b,
       (SELECT id FROM pub ORDER BY plan_code OFFSET 1 LIMIT 1) AS version_b;
ALTER TABLE pick ADD COLUMN price_b uuid;
UPDATE pick SET price_b = (SELECT p.id FROM billing.country_price_rows(pick.version_b, 'GB') p
                            WHERE p.billing_interval = 'month' AND p.archived_at IS NULL LIMIT 1);
GRANT SELECT ON pick TO authenticated;
SELECT pg_temp.ok((SELECT plan_a IS NOT NULL AND plan_b IS NOT NULL AND price_b IS NOT NULL FROM pick),
  'The replay provides two plans on sale with GB monthly prices');

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d8000000-0000-4000-8000-0000000000' || x)::uuid, x || '@offers.test'
    FROM unnest(ARRAY['f1', 'f3', 'a1', 'b1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@offers.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d8000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d8000000-0000-4000-8000-0000000000f3', 'platform_support');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, industry_code) VALUES
  ('d8000000-0000-4000-8000-00000000c00a', 'Offer Alpha', 'GB', 'GBP', 12, 31, 'UTC', 'd8000000-0000-4000-8000-0000000000a1', 'general_business'),
  ('d8000000-0000-4000-8000-00000000c00b', 'Offer Beta', 'GB', 'GBP', 12, 31, 'UTC', 'd8000000-0000-4000-8000-0000000000b1', 'general_business');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d8000000-0000-4000-8000-00000000c00a', 'd8000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('d8000000-0000-4000-8000-00000000c00b', 'd8000000-0000-4000-8000-0000000000b1', 'owner', 'active');
INSERT INTO public.company_subscriptions (company_id, plan_code, status, provider, currency, price_version_id, trial_ends_at)
SELECT c, (SELECT plan_a FROM pick), 'trialing', 'none', 'GBP', (SELECT version_a FROM pick), now() + interval '10 days'
  FROM unnest(ARRAY['d8000000-0000-4000-8000-00000000c00a', 'd8000000-0000-4000-8000-00000000c00b']::uuid[]) c
ON CONFLICT (company_id) DO UPDATE SET plan_code = EXCLUDED.plan_code, status = 'trialing', provider = 'none',
  price_version_id = EXCLUDED.price_version_id, trial_ends_at = EXCLUDED.trial_ends_at;
SELECT set_config('linkbooks.trusted', 'off', false);

-- Staff preparation rules.
SET ROLE authenticated;
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', NULL, 'Self offer', NULL, now() + interval '7 days', 'Customer')$$, '42501', NULL,
  'A customer cannot prepare an offer');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', NULL, 'Support offer', NULL, now() + interval '7 days', 'Support')$$, '42501', NULL,
  'Platform support cannot prepare an offer');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_save_coupon('{"code":"alpha15","name":"Alpha 15%","kind":"percent","percentBps":1500,
  "durationType":"once","intervals":"any","active":true}', 'Alpha deal') ->> 'code') = 'ALPHA15', 'A promo code exists for the offer');
SELECT pg_temp.ok(public.platform_set_coupon_eligibility('ALPHA15', '[]', '["d8000000-0000-4000-8000-00000000c00a"]', 'Alpha only')
  ->> 'code' = 'ALPHA15', 'The code is restricted to business A');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00b',
  (SELECT plan_b FROM pick), 'month', 'ALPHA15', 'Beta offer', NULL, now() + interval '7 days', 'Wrong business')$$,
  '22023', 'does not apply', 'A code restricted to another business is refused');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  'no_such_plan', 'month', NULL, 'Bad plan', NULL, now() + interval '7 days', 'Bad')$$, '55000', 'not on sale',
  'A plan that is not on sale is refused');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', NULL, 'Too long', NULL, now() + interval '90 days', 'Long')$$, '22023', '60 days',
  'Offers expire within 60 days');
SELECT pg_temp.ok((public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', 'alpha15', 'Upgrade with 15% off', 'Your first month at 15% off.',
  now() + interval '7 days', 'Sales call') ->> 'status') = 'pending', 'Staff prepare an offer with a promo code');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'year', NULL, 'Second', NULL, now() + interval '7 days', 'Twice')$$, '23505', 'open offer',
  'Only one open offer per business');
RESET ROLE;
CREATE TEMP TABLE first_offer AS SELECT id FROM billing.commercial_offers WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a';
GRANT SELECT ON first_offer TO authenticated;

-- Customer review.
SET ROLE authenticated;
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.ok(
  (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'offers' -> 0 ->> 'available')::boolean
  AND (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'offers' -> 0 -> 'proposed' -> 'coupon' ->> 'code') = 'ALPHA15'
  AND jsonb_typeof(public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'offers' -> 0 -> 'featureChanges') = 'array'
  AND (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'current' ->> 'planCode') = (SELECT plan_a FROM pick),
  'The billing administrator sees the current plan, the proposed price with the code, and feature changes');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.err($$SELECT public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a')$$, '42501', NULL,
  'Another business cannot read the offer');
SELECT pg_temp.err($$SELECT public.billing_decide_commercial_offer((SELECT id FROM first_offer), 'accept', NULL)$$, '42501', NULL,
  'Another business cannot accept the offer');

-- Withdrawal closes it.
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_withdraw_commercial_offer((SELECT id FROM first_offer), 'Pricing error') ->> 'status') = 'withdrawn',
  'Staff withdraw an open offer');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.billing_decide_commercial_offer((SELECT id FROM first_offer), 'accept', NULL)$$, '55000', 'no longer open',
  'A withdrawn offer cannot be accepted');

-- Rejection.
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00b',
  (SELECT plan_b FROM pick), 'month', NULL, 'Beta upgrade', NULL, now() + interval '7 days', 'Beta call') ->> 'status') = 'pending',
  'Staff prepare an offer for business B');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.ok((public.billing_decide_commercial_offer(
  (SELECT (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00b') -> 'offers' -> 0 ->> 'id')::uuid),
  'reject', 'Not this year') ->> 'status') = 'rejected', 'The customer rejects an offer with a note');

-- Acceptance records authorisation only.
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', NULL, 'Upgrade', NULL, now() + interval '7 days', 'Second attempt') ->> 'status') = 'pending',
  'Staff prepare a new offer after withdrawal');
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.ok((public.billing_decide_commercial_offer(
  (SELECT (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'offers' -> 0 ->> 'id')::uuid),
  'accept', NULL) ->> 'status') = 'accepted', 'The customer accepts the offer');
RESET ROLE;
SELECT pg_temp.ok((SELECT plan_code = (SELECT plan_a FROM pick) AND provider = 'none' FROM public.company_subscriptions
  WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a'),
  'Accepting does not change the subscription or access');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.platform_audit WHERE action = 'offer.rejected' AND reason = 'Not this year'
    AND actor_user_id = 'd8000000-0000-4000-8000-0000000000b1')
  AND EXISTS (SELECT 1 FROM public.platform_audit WHERE action = 'offer.accepted' AND reason = 'Customer decision'
    AND actor_user_id = 'd8000000-0000-4000-8000-0000000000a1'),
  'Customer decisions on offers are recorded in the platform audit log');

-- Completion only from provider-confirmed state on the offered plan.
SELECT set_config('linkbooks.trusted', 'on', false);
UPDATE public.company_subscriptions SET status = 'active', provider = 'stripe', provider_subscription_id = 'sub_test_other',
  plan_code = (SELECT plan_a FROM pick), billing_interval = 'month',
  plan_price_id = (SELECT p.id FROM billing.country_price_rows((SELECT version_a FROM pick), 'GB') p
                    WHERE p.billing_interval = 'month' AND p.archived_at IS NULL LIMIT 1)
 WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a';
SELECT pg_temp.ok((SELECT status FROM billing.commercial_offers WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a'
  AND status IN ('accepted', 'completed')) = 'accepted', 'A paid subscription on a different plan does not complete the offer');
UPDATE public.company_subscriptions SET plan_code = (SELECT plan_b FROM pick), plan_price_id = (SELECT price_b FROM pick),
  price_version_id = (SELECT version_b FROM pick)
 WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a';
SELECT set_config('linkbooks.trusted', 'off', false);
SELECT pg_temp.ok((SELECT completed_at IS NOT NULL FROM billing.commercial_offers WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a'
  AND status = 'completed'), 'The provider-confirmed subscription on the offered plan completes the offer');

-- A paid subscription cannot be offered a promo code.
SET ROLE authenticated;
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_a FROM pick), 'month', 'ALPHA15', 'Back down', NULL, now() + interval '7 days', 'Code')$$, '55000', 'new subscriptions',
  'Promo codes are refused for paid subscriptions');
SELECT pg_temp.err($$SELECT public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00a',
  (SELECT plan_b FROM pick), 'month', NULL, 'Same', NULL, now() + interval '7 days', 'Same')$$, '55000', 'already on that plan',
  'An offer for the current plan and period is refused');

-- Expiry.
SELECT pg_temp.ok((public.platform_create_commercial_offer('d8000000-0000-4000-8000-00000000c00b',
  (SELECT plan_b FROM pick), 'year', NULL, 'Yearly', NULL, now() + interval '7 days', 'Yearly pitch') ->> 'status') = 'pending',
  'A yearly offer is prepared for business B');
RESET ROLE;
UPDATE billing.commercial_offers SET expires_at = now() - interval '1 minute'
 WHERE company_id = 'd8000000-0000-4000-8000-00000000c00b' AND status = 'pending';
SET ROLE authenticated;
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.ok((public.billing_company_offers('d8000000-0000-4000-8000-00000000c00b') -> 'offers' -> 0 ->> 'status') = 'expired',
  'An offer past its expiry shows as expired');
SELECT pg_temp.err($$SELECT public.billing_decide_commercial_offer(
  (SELECT (public.billing_company_offers('d8000000-0000-4000-8000-00000000c00b') -> 'offers' -> 0 ->> 'id')::uuid), 'accept', NULL)$$,
  '55000', 'expired', 'An expired offer cannot be accepted');

-- Staff view and audit.
SELECT pg_temp.as_user('d8000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok(jsonb_array_length(public.platform_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'offers') = 2
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_company_offers('d8000000-0000-4000-8000-00000000c00a') -> 'promoCodes') p
              WHERE p ->> 'code' = 'ALPHA15'),
  'Staff see the offer history and the codes available to the business');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.platform_audit WHERE entity_type = 'commercial_offer'
  AND action IN ('offer.created', 'offer.withdrawn')) = 5, 'Staff offer actions are audited');
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.billing_company_offers('d8000000-0000-4000-8000-00000000c00a')$$, '42501', NULL,
  'Anonymous callers cannot read offers');
RESET ROLE;
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'billing.commercial_offers', 'SELECT'),
  'App users cannot read the offers table directly');

-- Customer subscription history (20261206110000).
RESET ROLE;
SELECT pg_temp.ok(
  (SELECT array_agg(DISTINCT event_type) FROM billing.subscription_events
    WHERE company_id = 'd8000000-0000-4000-8000-00000000c00b' AND event_type LIKE 'offer\_%')
    @> ARRAY['offer_received', 'offer_declined']
  AND EXISTS (SELECT 1 FROM billing.subscription_events WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a'
    AND event_type = 'offer_withdrawn' AND source = 'platform')
  AND EXISTS (SELECT 1 FROM billing.subscription_events WHERE company_id = 'd8000000-0000-4000-8000-00000000c00a'
    AND event_type = 'offer_accepted' AND source = 'customer'),
  'Offers and the customer''s decisions appear in the customer subscription history');
INSERT INTO billing.trial_extensions (company_id, previous_ends_at, new_ends_at, days_added, source, reason, notes, created_by)
VALUES ('d8000000-0000-4000-8000-00000000c00b', now(), now() + interval '7 days', 7, 'manual', 'QA extend', '',
  'd8000000-0000-4000-8000-0000000000f1');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM billing.subscription_events WHERE company_id = 'd8000000-0000-4000-8000-00000000c00b'
    AND event_type = 'trial_extended' AND source = 'platform' AND details ? 'newEndsAt'),
  'A staff trial extension appears in the customer subscription history');

BEGIN;
DROP TRIGGER company_subscriptions_complete_offers ON public.company_subscriptions;
DROP FUNCTION billing.complete_commercial_offers(), public.billing_company_offers(uuid),
  public.billing_decide_commercial_offer(uuid, text, text), public.platform_company_offers(uuid),
  public.platform_create_commercial_offer(uuid, text, text, text, text, text, timestamptz, text),
  public.platform_withdraw_commercial_offer(uuid, text);
DROP TABLE billing.commercial_offers CASCADE;
SELECT pg_temp.ok(to_regclass('billing.commercial_offers') IS NULL, 'The documented rollback runs');
ROLLBACK;
