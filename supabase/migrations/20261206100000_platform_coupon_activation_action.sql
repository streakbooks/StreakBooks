-- Promotion codes: record a first turn-on as 'coupon.activated' and only a return from suspension as
-- 'coupon.resumed' (QA 4 Dec 2026: the first turn-on of QATEST10 was logged as "resumed").
-- Existing audit rows are unchanged (append-only). Behaviour is otherwise identical.
-- Rollback: re-run platform_set_coupon_status from 20261130240000_platform_promotions.sql.

CREATE OR REPLACE FUNCTION public.platform_set_coupon_status(_code text, _active boolean, _reason text) RETURNS jsonb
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
  -- A first turn-on is 'coupon.activated'; turning a suspended code back on is 'coupon.resumed'.
  PERFORM private.platform_log(CASE WHEN NOT _active THEN 'coupon.suspended'
      WHEN before_row.suspended_at IS NOT NULL THEN 'coupon.resumed' ELSE 'coupon.activated' END, 'coupon', _code,
    to_jsonb(before_row), to_jsonb(after_row), why);
  RETURN jsonb_build_object('code', _code, 'active', _active);
END $$;
