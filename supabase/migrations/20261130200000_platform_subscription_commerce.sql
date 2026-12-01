-- Platform subscription commerce: staff-initiated cancellation, withdrawal and trial plan changes.
--
-- Adds three platform RPCs. Each requires platform billing.manage (MFA + live session via
-- private.require_platform), a stated reason, locks the subscription row, records a
-- subscription event (source 'platform'), billing.write_audit and private.platform_log.
--
--   public.platform_cancel_subscription(company, timing, reason)
--     Reuses billing.cancellation_eligibility and billing.cancellation_requests, so the
--     customer cancellation rules, the one-open-request index and the job sweep all apply.
--     Stripe/Razorpay subscriptions: only at period end, and only through the provider:
--     the request starts 'pending_provider'; server code cancels at the provider and the
--     service role confirms with billing_confirm_provider_cancellation (unchanged).
--     No-card subscriptions: 'period_end' (scheduled, applied by the sweep) or 'now'.
--   public.platform_reverse_cancellation(company, reason)
--     No-card: reversed here. Stripe: returns needs_provider; server code withdraws at
--     Stripe and confirms with billing_confirm_provider_reversal (unchanged). Razorpay
--     cancellations are not reversible (request.reversible = false) and are refused.
--   public.platform_change_trial_plan(company, plan, interval, reason)
--     No-card trials only. The plan must be on sale (published, live, price-book) with a
--     price for the company's country and the interval; the price snapshot is stored as
--     a checkout would store it. Card and mandate subscriptions change plan only through
--     the customer-authorised provider flow, so this function refuses them.
--
-- No existing function, table, policy or grant is changed. No data is modified.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.platform_change_trial_plan(uuid, text, text, text);
--   DROP FUNCTION IF EXISTS public.platform_reverse_cancellation(uuid, text);
--   DROP FUNCTION IF EXISTS public.platform_cancel_subscription(uuid, text, text);

CREATE FUNCTION public.platform_cancel_subscription(_company_id uuid, _timing text, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  sub public.company_subscriptions%ROWTYPE;
  eligibility jsonb;
  via_provider boolean;
  effective timestamptz;
  account uuid;
  req billing.cancellation_requests%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  IF _timing IS NULL OR _timing NOT IN ('period_end', 'now') THEN
    RAISE EXCEPTION 'Choose when the cancellation takes effect' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO sub FROM public.company_subscriptions WHERE company_id = _company_id FOR UPDATE;
  eligibility := billing.cancellation_eligibility(sub, now());
  IF NOT (eligibility ->> 'allowed')::boolean THEN
    RAISE EXCEPTION '%', eligibility ->> 'reason' USING ERRCODE = 'P0001';
  END IF;
  via_provider := coalesce((eligibility ->> 'viaProvider')::boolean, false);
  IF via_provider AND _timing = 'now' THEN
    RAISE EXCEPTION 'Card and mandate subscriptions end at the period end. Use a refund for money already collected.'
      USING ERRCODE = 'P0001';
  END IF;
  effective := CASE WHEN _timing = 'now' THEN now() ELSE (eligibility ->> 'effectiveAt')::timestamptz END;
  account := (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = _company_id);

  INSERT INTO billing.cancellation_requests (company_id, billing_account_id, requested_by, policy_document_id,
    policy_version, confirmed, reason_code, reason_text, from_status, plan_code, effective_at, status, provider, reversible)
  VALUES (_company_id, account, auth.uid(), NULL, NULL, true, NULL, left('Platform: ' || why, 1000), sub.status,
    sub.plan_code, effective,
    CASE WHEN via_provider THEN 'pending_provider' ELSE 'scheduled' END,
    CASE WHEN via_provider THEN sub.provider END,
    coalesce((eligibility ->> 'reversible')::boolean, true))
  RETURNING * INTO req;

  PERFORM private.platform_log('subscription.cancel_requested', 'company_subscription', _company_id::text,
    jsonb_build_object('status', sub.status, 'planCode', sub.plan_code),
    jsonb_build_object('requestId', req.id, 'timing', _timing, 'effectiveAt', effective, 'provider', req.provider),
    why);

  IF via_provider THEN
    -- Server code cancels at the provider, then the service role confirms the request.
    RETURN jsonb_build_object('requestId', req.id, 'effectiveAt', effective, 'status', 'pending_provider',
      'provider', sub.provider, 'reversible', req.reversible);
  END IF;

  PERFORM billing.set_event_context(jsonb_build_object('type', 'cancellation_scheduled', 'source', 'platform',
    'effectiveAt', effective, 'details', jsonb_build_object('requestId', req.id, 'reason', why)));
  UPDATE public.company_subscriptions SET cancel_at_period_end = true, updated_at = now()
   WHERE company_id = _company_id;
  PERFORM billing.set_event_context(NULL);
  PERFORM billing.write_audit('subscription.cancel_scheduled', 'subscription', _company_id::text, account,
    jsonb_build_object('status', sub.status, 'planCode', sub.plan_code),
    jsonb_build_object('effectiveAt', effective, 'requestId', req.id, 'source', 'platform'), why);
  IF effective <= now() THEN
    PERFORM billing.apply_cancellation(req.id, 'platform');
  END IF;
  RETURN jsonb_build_object('requestId', req.id, 'effectiveAt', effective,
    'status', CASE WHEN effective <= now() THEN 'effective' ELSE 'scheduled' END,
    'provider', NULL, 'reversible', req.reversible);
END
$$;

CREATE FUNCTION public.platform_reverse_cancellation(_company_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  req billing.cancellation_requests%ROWTYPE;
  sub public.company_subscriptions%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO req FROM billing.cancellation_requests
   WHERE company_id = _company_id AND status = 'scheduled' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No cancellation is scheduled' USING ERRCODE = 'P0001';
  END IF;
  IF req.effective_at <= now() THEN
    RAISE EXCEPTION 'The cancellation has already taken effect' USING ERRCODE = 'P0001';
  END IF;
  IF NOT req.reversible THEN
    RAISE EXCEPTION 'This payment provider cannot undo a cancellation. The customer can subscribe again after it ends.'
      USING ERRCODE = 'P0001';
  END IF;
  PERFORM private.platform_log('subscription.cancel_reverse_requested', 'company_subscription', _company_id::text,
    jsonb_build_object('requestId', req.id, 'effectiveAt', req.effective_at),
    jsonb_build_object('provider', req.provider), why);
  IF req.provider IS NOT NULL THEN
    SELECT * INTO sub FROM public.company_subscriptions WHERE company_id = _company_id;
    -- Server code withdraws it at the provider, then confirms with billing_confirm_provider_reversal.
    RETURN jsonb_build_object('requestId', req.id, 'status', 'needs_provider', 'provider', req.provider,
      'providerSubscriptionId', sub.provider_subscription_id);
  END IF;
  UPDATE billing.cancellation_requests SET status = 'reversed', reversed_at = now(), reversed_by = auth.uid()
   WHERE id = req.id;
  PERFORM billing.set_event_context(jsonb_build_object('type', 'cancellation_reversed', 'source', 'platform',
    'details', jsonb_build_object('requestId', req.id, 'reason', why)));
  UPDATE public.company_subscriptions SET cancel_at_period_end = false, updated_at = now()
   WHERE company_id = _company_id;
  PERFORM billing.set_event_context(NULL);
  PERFORM billing.write_audit('subscription.cancel_reversed', 'subscription', _company_id::text, req.billing_account_id,
    jsonb_build_object('effectiveAt', req.effective_at), jsonb_build_object('requestId', req.id, 'source', 'platform'), why);
  RETURN jsonb_build_object('requestId', req.id, 'status', 'reversed');
END
$$;

CREATE FUNCTION public.platform_change_trial_plan(_company_id uuid, _plan_code text, _interval text, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  sub public.company_subscriptions%ROWTYPE;
  country char(2);
  version public.plan_versions%ROWTYPE;
  price public.plan_prices%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  IF _interval IS NULL OR _interval NOT IN ('month', 'year') THEN
    RAISE EXCEPTION 'Billing period must be monthly or yearly' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO sub FROM public.company_subscriptions WHERE company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This organisation has no subscription.' USING ERRCODE = 'P0001';
  END IF;
  IF sub.provider <> 'none' THEN
    RAISE EXCEPTION 'Card and mandate subscriptions change plan through the customer-authorised provider flow.'
      USING ERRCODE = 'P0001';
  END IF;
  IF sub.status <> 'trialing' THEN
    RAISE EXCEPTION 'Only a no-card trial can change plan here.' USING ERRCODE = 'P0001';
  END IF;
  IF sub.plan_code = _plan_code AND sub.billing_interval = _interval THEN
    RAISE EXCEPTION 'That is already the current plan and billing period.' USING ERRCODE = 'P0001';
  END IF;
  SELECT upper(c.country_code) INTO country FROM public.companies c WHERE c.id = _company_id;
  SELECT v.* INTO version FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
   WHERE v.plan_code = _plan_code AND v.status = 'published' AND v.visibility = 'live' AND v.price_book
     AND bp.is_active AND bp.pricing_source = 'price_book'
   ORDER BY v.version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That plan is not on sale' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.* INTO price FROM billing.country_price_rows(version.id, country) p
   WHERE p.billing_interval = _interval AND p.archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That billing period is not offered for this plan in this country' USING ERRCODE = 'P0001';
  END IF;

  PERFORM billing.set_event_context(jsonb_build_object('type', 'plan_changed', 'source', 'platform',
    'details', jsonb_build_object('reason', why, 'planPriceId', price.id, 'interval', _interval)));
  UPDATE public.company_subscriptions
     SET plan_code = _plan_code,
         billing_interval = _interval,
         price_version_id = version.id,
         plan_price_id = price.id,
         currency = price.currency,
         unit_amount_minor = price.amount_minor,
         scheduled_plan_code = NULL,
         scheduled_at = NULL,
         updated_at = now()
   WHERE company_id = _company_id;
  PERFORM billing.set_event_context(NULL);
  PERFORM billing.write_audit('subscription.plan_changed', 'subscription', _company_id::text,
    (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = _company_id),
    jsonb_build_object('planCode', sub.plan_code, 'interval', sub.billing_interval),
    jsonb_build_object('planCode', _plan_code, 'interval', _interval, 'planPriceId', price.id, 'source', 'platform'), why);
  PERFORM private.platform_log('subscription.trial_plan_changed', 'company_subscription', _company_id::text,
    jsonb_build_object('planCode', sub.plan_code, 'interval', sub.billing_interval),
    jsonb_build_object('planCode', _plan_code, 'interval', _interval, 'amountMinor', price.amount_minor,
      'currency', price.currency), why);
  RETURN jsonb_build_object('planCode', _plan_code, 'planName', version.name, 'interval', _interval,
    'currency', price.currency, 'amountMinor', price.amount_minor, 'trialEndsAt', sub.trial_ends_at);
END
$$;

REVOKE ALL ON FUNCTION public.platform_cancel_subscription(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_reverse_cancellation(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_change_trial_plan(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_cancel_subscription(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_reverse_cancellation(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_change_trial_plan(uuid, text, text, text) TO authenticated;
