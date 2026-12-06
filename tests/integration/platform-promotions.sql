-- Promotions on the FULL migration replay: eligibility in the one coupon evaluator used by quote
-- and attach, suspend/resume, permissions, lookup and audit.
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
-- The checkout evaluator, as quote and attach call it (system context).
CREATE FUNCTION pg_temp.eval(_company uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  RETURN billing.coupon_evaluation('spring10', _company, 'standard', 'month', 'GBP', 10000);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.billing_offers WHERE industries IS NOT NULL OR company_ids IS NOT NULL OR suspended_at IS NOT NULL),
  'Existing codes keep no eligibility restriction and are not marked suspended');

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('d7000000-0000-4000-8000-0000000000' || x)::uuid, x || '@promos.test'
    FROM unnest(ARRAY['f1', 'f3', 'a1', 'b1', 'c1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@promos.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('d7000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('d7000000-0000-4000-8000-0000000000f3', 'platform_support');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by, industry_code) VALUES
  ('d7000000-0000-4000-8000-00000000c00a', 'Promo Alpha', 'GB', 'GBP', 12, 31, 'UTC', 'd7000000-0000-4000-8000-0000000000a1', 'general_business'),
  ('d7000000-0000-4000-8000-00000000c00b', 'Promo Beta', 'GB', 'GBP', 12, 31, 'UTC', 'd7000000-0000-4000-8000-0000000000b1', 'general_business'),
  ('d7000000-0000-4000-8000-00000000c00c', 'Promo 100% Retail', 'GB', 'GBP', 12, 31, 'UTC', 'd7000000-0000-4000-8000-0000000000c1', 'retail');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('d7000000-0000-4000-8000-00000000c00a', 'd7000000-0000-4000-8000-0000000000a1', 'owner', 'active');
SELECT set_config('linkbooks.trusted', 'off', false);

SET ROLE authenticated;
SELECT pg_temp.as_user('d7000000-0000-4000-8000-0000000000a1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_promotions()$$, '42501', NULL, 'A customer cannot read promotions');
SELECT pg_temp.err($$SELECT public.platform_set_coupon_status('WELCOME20', true, 'Customer')$$, '42501', NULL,
  'A customer cannot change a code''s status');
SELECT pg_temp.as_user('d7000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_promotions()$$, '42501', NULL, 'Platform support cannot read promotions');

SELECT pg_temp.as_user('d7000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.err($$SELECT public.platform_promotions()$$, '42501', NULL, 'Promotions require MFA');
SELECT pg_temp.as_user('d7000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_save_coupon('{"code":"spring10","name":"Spring 10%","kind":"percent","percentBps":1000,
  "durationType":"once","intervals":"any","active":true}', 'Spring campaign') ->> 'code') = 'SPRING10',
  'A platform owner creates a code through the existing coupon path');
RESET ROLE;
SELECT pg_temp.ok((pg_temp.eval('d7000000-0000-4000-8000-00000000c00a') ->> 'valid')::boolean
  AND (pg_temp.eval('d7000000-0000-4000-8000-00000000c00a') ->> 'discountMinor')::bigint = 1000,
  'Without eligibility rules the code is valid for any business');

-- Industry eligibility.
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.platform_set_coupon_eligibility('SPRING10', '["no_such"]', '[]', 'Bad')$$,
  '22023', 'Unknown industry', 'Unknown industries are refused');
SELECT pg_temp.err($$SELECT public.platform_set_coupon_eligibility('SPRING10', '[]', '["not-a-uuid"]', 'Bad')$$,
  '22023', NULL, 'Malformed business ids are refused');
SELECT pg_temp.err($$SELECT public.platform_set_coupon_eligibility('SPRING10', '["retail"]', '[]', 'x')$$,
  '22023', 'reason', 'Eligibility changes need a reason');
SELECT pg_temp.ok(public.platform_set_coupon_eligibility('SPRING10', '["retail"]', '[]', 'Retail only') -> 'industries' = '["retail"]',
  'Staff restrict a code to an industry');
RESET ROLE;
SELECT pg_temp.ok(NOT (pg_temp.eval('d7000000-0000-4000-8000-00000000c00a') ->> 'valid')::boolean
  AND pg_temp.eval('d7000000-0000-4000-8000-00000000c00a') ->> 'reason' = 'This code is not available for your type of business.',
  'A business outside the industry is refused at checkout');
SELECT pg_temp.ok((pg_temp.eval('d7000000-0000-4000-8000-00000000c00c') ->> 'valid')::boolean,
  'A business in the industry can use the code');

-- Customer eligibility.
SET ROLE authenticated;
SELECT pg_temp.ok(public.platform_set_coupon_eligibility('SPRING10', '[]', '["d7000000-0000-4000-8000-00000000c00b"]', 'Beta win-back')
  -> 'industries' = 'null'::jsonb, 'Staff restrict a code to a named business and clear the industry rule');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.eval('d7000000-0000-4000-8000-00000000c00a') ->> 'reason' = 'This code is not available for your business.'
  AND (pg_temp.eval('d7000000-0000-4000-8000-00000000c00b') ->> 'valid')::boolean,
  'Only the named business can use a customer-specific code');

-- Suspend and resume.
SET ROLE authenticated;
SELECT pg_temp.ok((public.platform_set_coupon_status('SPRING10', false, 'Fraud review') ->> 'active')::boolean = false,
  'Staff suspend a code with a reason');
SELECT pg_temp.err($$SELECT public.platform_set_coupon_status('SPRING10', false, 'Again')$$, '55000', 'already paused',
  'Suspending a suspended code is refused');
RESET ROLE;
SELECT pg_temp.ok(NOT (pg_temp.eval('d7000000-0000-4000-8000-00000000c00b') ->> 'valid')::boolean,
  'A suspended code is refused at checkout');
SET ROLE authenticated;
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_promotions() -> 'promotions') p
  WHERE p ->> 'code' = 'SPRING10' AND p ->> 'status' = 'suspended' AND p ->> 'suspendedReason' = 'Fraud review'
    AND p -> 'companies' -> 0 ->> 'name' = 'Promo Beta'),
  'The read model shows the suspension, its reason and the named business');
SELECT pg_temp.ok((public.platform_set_coupon_status('SPRING10', true, 'Review cleared') ->> 'active')::boolean,
  'Staff resume a code');
RESET ROLE;
SELECT pg_temp.ok((pg_temp.eval('d7000000-0000-4000-8000-00000000c00b') ->> 'valid')::boolean,
  'A resumed code works again');
SELECT pg_temp.ok((SELECT action FROM public.platform_audit WHERE entity_id = 'SPRING10' AND reason = 'Review cleared')
  = 'coupon.resumed', 'Turning a suspended code back on is recorded as a resume');
UPDATE public.billing_offers SET is_active = false, suspended_at = NULL WHERE code = 'WELCOME20';
SET ROLE authenticated;
SELECT pg_temp.ok((public.platform_set_coupon_status('WELCOME20', true, 'Launch day') ->> 'active')::boolean,
  'Staff turn on a code that was never on');
RESET ROLE;
SELECT pg_temp.ok((SELECT action FROM public.platform_audit WHERE entity_id = 'WELCOME20' AND reason = 'Launch day')
  = 'coupon.activated', 'A first turn-on is recorded as an activation, not a resume');
UPDATE public.billing_offers SET is_active = false, starts_on = current_date - 30, ends_on = current_date - 1 WHERE code = 'SPRING10';
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.platform_set_coupon_status('SPRING10', true, 'Revive')$$, '55000', 'expired',
  'An expired code cannot be turned back on without a new end date');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_promotions() -> 'history') h
  WHERE h ->> 'action' = 'coupon.suspended' AND h ->> 'reason' = 'Fraud review')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_promotions() -> 'history') h
  WHERE h ->> 'action' = 'coupon.eligibility_changed' AND h ->> 'reason' = 'Beta win-back'),
  'Status and eligibility changes are audited with their reasons');

-- Business lookup.
SELECT pg_temp.ok(jsonb_array_length(public.platform_find_businesses('Promo')) = 3
  AND jsonb_array_length(public.platform_find_businesses('100%')) = 1
  AND jsonb_array_length(public.platform_find_businesses('%%')) = 0
  AND jsonb_array_length(public.platform_find_businesses('d7000000-0000-4000-8000-00000000c00b')) = 1
  AND jsonb_array_length(public.platform_find_businesses('P')) = 0,
  'Business lookup matches names literally (wildcards escaped), exact ids, and needs 2+ characters');

RESET ROLE;
SET ROLE anon;
SELECT pg_temp.err($$SELECT public.platform_promotions()$$, '42501', NULL, 'Anonymous callers cannot read promotions');
RESET ROLE;

BEGIN;
DROP FUNCTION public.platform_promotions(), public.platform_find_businesses(text),
  public.platform_set_coupon_status(text, boolean, text), public.platform_set_coupon_eligibility(text, jsonb, jsonb, text);
SELECT pg_temp.ok(to_regprocedure('public.platform_promotions()') IS NULL, 'The documented function rollback runs');
ROLLBACK;
