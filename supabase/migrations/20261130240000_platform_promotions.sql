-- Promotions workspace: industry and customer eligibility for promo codes, explicit suspend and
-- resume, and one read model for the Platform Admin Promotions pages.
--
-- Codes keep working through the existing checkout path (billing_quote_coupon,
-- billing_attach_coupon, billing_redeem_coupon on a verified provider payment). This migration
-- only adds two eligibility rules to billing.coupon_evaluation, which both quote and attach use,
-- so a code restricted to an industry or to named businesses is refused everywhere else.
--
-- Production impact: the new columns are NULL (no restriction) for every existing code, so every
-- evaluation result is unchanged until staff set eligibility. No discount terms change.
--
-- Rollback (in one transaction):
--   DROP FUNCTION public.platform_promotions(), public.platform_find_businesses(text),
--     public.platform_set_coupon_status(text, boolean, text),
--     public.platform_set_coupon_eligibility(text, jsonb, jsonb, text);
--   Re-create billing.coupon_evaluation exactly as in 20261105223023_billing_coupons.sql.
--   ALTER TABLE public.billing_offers DROP COLUMN industries, DROP COLUMN company_ids,
--     DROP COLUMN suspended_at, DROP COLUMN suspended_by, DROP COLUMN suspended_reason;

ALTER TABLE public.billing_offers
  ADD COLUMN IF NOT EXISTS industries text[],
  ADD COLUMN IF NOT EXISTS company_ids uuid[],
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS suspended_by uuid,
  ADD COLUMN IF NOT EXISTS suspended_reason text;
DO $$ BEGIN
  ALTER TABLE public.billing_offers ADD CONSTRAINT billing_offers_eligibility_shape CHECK (
    (industries IS NULL OR cardinality(industries) BETWEEN 1 AND 100)
    AND (company_ids IS NULL OR cardinality(company_ids) BETWEEN 1 AND 500)
    AND (suspended_reason IS NULL OR char_length(suspended_reason) <= 1000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 1. Eligibility in the one coupon evaluator used by quote and attach
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE
  d text := pg_get_functiondef('billing.coupon_evaluation(text,uuid,text,text,text,bigint)'::regprocedure);
  marker text := $m$    RETURN jsonb_build_object('valid', false, 'reason', 'This code is not available in your country.');
  END IF;$m$;
BEGIN
  IF position('This code is only for named businesses' IN d) > 0 THEN
    RETURN;
  END IF;
  IF position(marker IN d) = 0 THEN
    RAISE EXCEPTION 'billing.coupon_evaluation has changed; the promotions patch was not applied';
  END IF;
  d := replace(d, marker, marker || $add$
  -- This code is only for named businesses / industries (platform promotions).
  IF offer.company_ids IS NOT NULL AND NOT (_company_id = ANY (offer.company_ids)) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'This code is not available for your business.');
  END IF;
  IF offer.industries IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.companies c WHERE c.id = _company_id AND c.industry_code = ANY (offer.industries)) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'This code is not available for your type of business.');
  END IF;$add$);
  EXECUTE d;
END $patch$;

-- ---------------------------------------------------------------------------
-- 2. Staff actions
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.platform_set_coupon_status(_code text, _active boolean, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row public.billing_offers%ROWTYPE;
  after_row public.billing_offers%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  SELECT * INTO before_row FROM public.billing_offers WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown promo code' USING ERRCODE = 'P0002'; END IF;
  IF _active IS NULL OR before_row.is_active = _active THEN
    RAISE EXCEPTION 'The code is already %', CASE WHEN before_row.is_active THEN 'active' ELSE 'paused' END
      USING ERRCODE = '55000';
  END IF;
  IF _active AND before_row.ends_on IS NOT NULL AND before_row.ends_on < current_date THEN
    RAISE EXCEPTION 'This code has expired. Change its end date before turning it on.' USING ERRCODE = '55000';
  END IF;
  IF _active AND before_row.kind NOT IN ('percent', 'amount') THEN
    RAISE EXCEPTION 'Codes of this kind only apply to earlier plans and cannot be turned on here' USING ERRCODE = '55000';
  END IF;
  UPDATE public.billing_offers SET is_active = _active,
    suspended_at = CASE WHEN _active THEN NULL ELSE now() END,
    suspended_by = CASE WHEN _active THEN NULL ELSE auth.uid() END,
    suspended_reason = CASE WHEN _active THEN NULL ELSE why END,
    updated_at = now()
   WHERE code = _code RETURNING * INTO after_row;
  PERFORM private.platform_log(CASE WHEN _active THEN 'coupon.resumed' ELSE 'coupon.suspended' END, 'coupon', _code,
    to_jsonb(before_row), to_jsonb(after_row), why);
  RETURN jsonb_build_object('code', _code, 'active', _active);
END $$;

-- Eligibility can change after a code has been used: it never changes a discount already given.
CREATE FUNCTION public.platform_set_coupon_eligibility(_code text, _industries jsonb, _company_ids jsonb, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row public.billing_offers%ROWTYPE;
  after_row public.billing_offers%ROWTYPE;
  v_industries text[];
  v_companies uuid[];
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  IF jsonb_typeof(coalesce(_industries, '[]'::jsonb)) <> 'array' OR jsonb_typeof(coalesce(_company_ids, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Industries and businesses must be lists' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_industries := ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(coalesce(_industries, '[]'::jsonb)) x ORDER BY x);
    v_companies := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(_company_ids, '[]'::jsonb)) x);
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Businesses must be chosen from the list' USING ERRCODE = '22023';
  END;
  IF cardinality(v_industries) > 100 OR cardinality(v_companies) > 500 THEN
    RAISE EXCEPTION 'Choose at most 100 industries and 500 businesses' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_industries) i WHERE NOT EXISTS (SELECT 1 FROM public.industries x WHERE x.code = i)) THEN
    RAISE EXCEPTION 'Unknown industry' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_companies) c WHERE NOT EXISTS (SELECT 1 FROM public.companies x WHERE x.id = c)) THEN
    RAISE EXCEPTION 'Unknown business' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO before_row FROM public.billing_offers WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown promo code' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.billing_offers SET
    industries = CASE WHEN cardinality(v_industries) = 0 THEN NULL ELSE v_industries END,
    company_ids = CASE WHEN cardinality(v_companies) = 0 THEN NULL ELSE v_companies END,
    updated_at = now()
   WHERE code = _code RETURNING * INTO after_row;
  PERFORM private.platform_log('coupon.eligibility_changed', 'coupon', _code,
    jsonb_build_object('industries', before_row.industries, 'companyIds', before_row.company_ids),
    jsonb_build_object('industries', after_row.industries, 'companyIds', after_row.company_ids), why);
  RETURN jsonb_build_object('code', _code, 'industries', to_jsonb(after_row.industries),
    'companyIds', to_jsonb(after_row.company_ids));
END $$;

-- Business lookup for customer-specific codes (name or exact id), at most 20 rows.
CREATE FUNCTION public.platform_find_businesses(_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  q text := btrim(coalesce(_query, ''));
  pattern text;
BEGIN
  PERFORM private.require_platform('billing.view');
  IF char_length(q) < 2 OR char_length(q) > 80 THEN
    RETURN '[]'::jsonb;
  END IF;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'countryCode', c.country_code,
      'industryCode', c.industry_code, 'isDemo', c.is_demo) ORDER BY c.name)
    FROM (SELECT * FROM public.companies x
           WHERE x.name ILIKE pattern OR x.id::text = lower(q)
           ORDER BY x.is_demo, x.name LIMIT 20) c), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------
-- 3. Read model
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.platform_promotions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('billing.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('billing.manage'),
    'today', current_date,
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'isActive', p.is_active)
        ORDER BY p.sort_order, p.code) FROM public.billing_plans p), '[]'::jsonb),
    'industries', coalesce((SELECT jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'status', i.status)
        ORDER BY i.name) FROM public.industries i), '[]'::jsonb),
    'currencies', coalesce((SELECT jsonb_agg(c.code::text ORDER BY c.code) FROM billing.currencies c WHERE c.is_active), '[]'::jsonb),
    'countries', coalesce((SELECT jsonb_agg(jsonb_build_object('code', c.code::text, 'name', c.name) ORDER BY c.name)
        FROM billing.countries c), '[]'::jsonb),
    'promotions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', o.code, 'name', o.name, 'kind', o.kind, 'percentBps', o.percent_bps, 'amountMinor', o.amount_minor,
        'amountCurrency', o.amount_currency::text, 'durationType', o.duration_type, 'durationMonths', o.duration_months,
        'intervals', o.intervals, 'planCodes', to_jsonb(o.plan_codes), 'countries', to_jsonb(o.countries::text[]),
        'industries', to_jsonb(o.industries),
        'companies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                                FROM public.companies c WHERE c.id = ANY (o.company_ids)), '[]'::jsonb),
        'startsOn', o.starts_on, 'endsOn', o.ends_on, 'maxRedemptions', o.max_redemptions,
        'redemptionCount', o.redemption_count, 'perAccountLimit', o.per_account_limit,
        'minPurchaseMinor', o.min_purchase_minor, 'minPurchaseCurrency', o.min_purchase_currency::text,
        'isActive', o.is_active, 'suspendedAt', o.suspended_at, 'suspendedReason', o.suspended_reason,
        'updatedAt', o.updated_at,
        'reserved', (SELECT count(*) FROM billing.coupon_redemptions r WHERE r.offer_code = o.code AND r.status = 'reserved'
                      AND r.created_at > now() - interval '24 hours'),
        'termsLocked', o.redemption_count > 0 OR EXISTS (SELECT 1 FROM billing.coupon_redemptions r WHERE r.offer_code = o.code)
                      OR EXISTS (SELECT 1 FROM billing.provider_coupon_mappings m WHERE m.offer_code = o.code),
        'mappings', coalesce((SELECT jsonb_agg(jsonb_build_object('provider', m.provider, 'mode', m.mode,
                      'currency', m.currency, 'couponId', m.provider_coupon_id) ORDER BY m.provider, m.mode)
                      FROM billing.provider_coupon_mappings m WHERE m.offer_code = o.code), '[]'::jsonb),
        'status', CASE
          WHEN NOT o.is_active AND o.suspended_at IS NOT NULL THEN 'suspended'
          WHEN NOT o.is_active THEN 'inactive'
          WHEN o.kind NOT IN ('percent', 'amount') THEN 'legacy'
          WHEN o.ends_on IS NOT NULL AND o.ends_on < current_date THEN 'expired'
          WHEN o.starts_on IS NOT NULL AND o.starts_on > current_date THEN 'scheduled'
          WHEN o.max_redemptions IS NOT NULL AND o.redemption_count >= o.max_redemptions THEN 'exhausted'
          ELSE 'active' END)
      ORDER BY o.updated_at DESC, o.code) FROM public.billing_offers o), '[]'::jsonb),
    'redemptions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'offerCode', r.offer_code, 'companyId', r.company_id,
        'companyName', (SELECT c.name FROM public.companies c WHERE c.id = r.company_id),
        'status', CASE WHEN r.status = 'reserved' AND r.created_at <= now() - interval '24 hours' THEN 'lapsed' ELSE r.status END,
        'discountMinor', (r.discount ->> 'discountMinor')::bigint, 'currency', r.discount ->> 'currency',
        'createdAt', r.created_at, 'redeemedAt', r.redeemed_at) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM billing.coupon_redemptions x ORDER BY x.created_at DESC LIMIT 300) r), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'code', h.entity_id,
        'reason', h.reason, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = h.actor_user_id),
        'at', h.created_at) ORDER BY h.created_at DESC, h.id DESC)
      FROM (SELECT * FROM public.platform_audit WHERE entity_type = 'coupon' ORDER BY created_at DESC, id DESC LIMIT 300) h),
      '[]'::jsonb)
  );
END $$;

REVOKE ALL ON FUNCTION public.platform_set_coupon_status(text, boolean, text),
  public.platform_set_coupon_eligibility(text, jsonb, jsonb, text), public.platform_find_businesses(text),
  public.platform_promotions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_set_coupon_status(text, boolean, text),
  public.platform_set_coupon_eligibility(text, jsonb, jsonb, text), public.platform_find_businesses(text),
  public.platform_promotions() TO authenticated;
