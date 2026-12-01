-- Customer-authorised commercial offers.
--
-- Platform staff prepare an offer for one business: a target plan and billing period, optionally
-- with a promo code for a new subscription. The business's billing administrators review the
-- current and proposed price and the feature changes, then accept or reject it. Accepting only
-- records the customer's authorisation; it changes no subscription and no access.
--
-- After accepting, the customer completes the change through the existing subscription paths
-- (new checkout, or a plan change with Stripe proration / Razorpay UPI and e-mandate migration).
-- The offer is marked completed only when public.company_subscriptions, which is written by
-- provider webhooks and server-side provider verification, shows a paid provider subscription
-- on the offered plan and period. A browser redirect never completes an offer.
--
-- Production impact: one new table with no rows, new functions and one AFTER trigger on
-- company_subscriptions that only updates billing.commercial_offers rows. No existing behaviour
-- changes.
--
-- Rollback (in one transaction):
--   DROP TRIGGER company_subscriptions_complete_offers ON public.company_subscriptions;
--   DROP FUNCTION billing.complete_commercial_offers(), public.billing_company_offers(uuid),
--     public.billing_decide_commercial_offer(uuid, text, text), public.platform_company_offers(uuid),
--     public.platform_create_commercial_offer(uuid, text, text, text, text, text, timestamptz, text),
--     public.platform_withdraw_commercial_offer(uuid, text), private.commercial_offer_json(billing.commercial_offers),
--     private.plan_feature_changes(uuid, uuid), private.live_plan_version(text);
--   DROP TABLE billing.commercial_offers;

CREATE TABLE IF NOT EXISTS billing.commercial_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES public.billing_plans(code),
  billing_interval text NOT NULL CHECK (billing_interval IN ('month', 'year')),
  offer_code text REFERENCES public.billing_offers(code),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  message text CHECK (message IS NULL OR char_length(message) <= 2000),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn', 'completed')),
  from_plan_code text,
  from_interval text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One open offer per business at a time.
CREATE UNIQUE INDEX IF NOT EXISTS commercial_offers_one_open
  ON billing.commercial_offers (company_id) WHERE status IN ('pending', 'accepted');
CREATE INDEX IF NOT EXISTS commercial_offers_company_idx ON billing.commercial_offers (company_id, created_at DESC);
ALTER TABLE billing.commercial_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.commercial_offers FROM PUBLIC;
DO $$ BEGIN
  REVOKE ALL ON billing.commercial_offers FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.live_plan_version(_plan_code text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.id FROM public.plan_versions v JOIN public.billing_plans bp ON bp.code = v.plan_code
   WHERE v.plan_code = _plan_code AND v.status = 'published' AND v.visibility = 'live' AND v.price_book
     AND bp.is_active AND bp.pricing_source = 'price_book'
   ORDER BY v.version_no DESC LIMIT 1;
$$;

-- Feature and limit differences between two plan versions (NULL "from" = no current plan).
CREATE OR REPLACE FUNCTION private.plan_feature_changes(_from uuid, _to uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH f AS (
    SELECT bf.key, bf.label,
      coalesce((SELECT l.enabled FROM public.plan_version_limits l WHERE l.version_id = _from AND l.feature_key = bf.key), bf.default_enabled) AS from_on,
      (SELECT l.limit_value FROM public.plan_version_limits l WHERE l.version_id = _from AND l.feature_key = bf.key) AS from_limit,
      coalesce((SELECT l.enabled FROM public.plan_version_limits l WHERE l.version_id = _to AND l.feature_key = bf.key), bf.default_enabled) AS to_on,
      (SELECT l.limit_value FROM public.plan_version_limits l WHERE l.version_id = _to AND l.feature_key = bf.key) AS to_limit
    FROM public.billing_features bf)
  SELECT coalesce(jsonb_agg(jsonb_build_object('featureKey', key, 'label', label,
      'change', CASE WHEN to_on AND NOT from_on THEN 'added' WHEN from_on AND NOT to_on THEN 'removed' ELSE 'limit' END,
      'fromLimit', CASE WHEN from_on THEN from_limit END, 'toLimit', CASE WHEN to_on THEN to_limit END)
    ORDER BY CASE WHEN to_on AND NOT from_on THEN 0 WHEN from_on AND NOT to_on THEN 1 ELSE 2 END, label), '[]'::jsonb)
  FROM f
  WHERE _to IS NOT NULL AND (from_on IS DISTINCT FROM to_on
     OR (from_on AND to_on AND from_limit IS DISTINCT FROM to_limit));
$$;

CREATE OR REPLACE FUNCTION private.commercial_offer_json(_o billing.commercial_offers) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', _o.id, 'companyId', _o.company_id, 'planCode', _o.plan_code,
    'planName', (SELECT p.name FROM public.billing_plans p WHERE p.code = _o.plan_code),
    'interval', _o.billing_interval, 'offerCode', _o.offer_code, 'title', _o.title, 'message', _o.message,
    'fromPlanCode', _o.from_plan_code, 'fromInterval', _o.from_interval,
    'status', CASE WHEN _o.status = 'pending' AND _o.expires_at <= now() THEN 'expired' ELSE _o.status END,
    'expiresAt', _o.expires_at, 'createdAt', _o.created_at,
    'createdByName', (SELECT p.full_name FROM public.profiles p WHERE p.id = _o.created_by),
    'decidedAt', _o.decided_at, 'decisionNote', _o.decision_note,
    'decidedByName', (SELECT p.full_name FROM public.profiles p WHERE p.id = _o.decided_by),
    'withdrawnAt', _o.withdrawn_at, 'withdrawnReason', _o.withdrawn_reason, 'completedAt', _o.completed_at);
$$;
REVOKE ALL ON FUNCTION private.live_plan_version(text), private.plan_feature_changes(uuid, uuid),
  private.commercial_offer_json(billing.commercial_offers) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Platform staff
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.platform_create_commercial_offer(_company_id uuid, _plan_code text, _interval text,
  _offer_code text, _title text, _message text, _expires_at timestamptz, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  sub public.company_subscriptions%ROWTYPE;
  country char(2);
  version_id uuid;
  promo public.billing_offers%ROWTYPE;
  v_row billing.commercial_offers%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
  paid boolean;
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  IF _interval NOT IN ('month', 'year') THEN
    RAISE EXCEPTION 'Choose monthly or yearly billing' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(coalesce(_title, ''))) NOT BETWEEN 3 AND 120 OR char_length(coalesce(_message, '')) > 2000 THEN
    RAISE EXCEPTION 'Enter a title (3-120 characters) and a message of up to 2000 characters' USING ERRCODE = '22023';
  END IF;
  IF _expires_at IS NULL OR _expires_at <= now() + interval '1 hour' OR _expires_at > now() + interval '60 days' THEN
    RAISE EXCEPTION 'The offer must expire between 1 hour and 60 days from now' USING ERRCODE = '22023';
  END IF;
  SELECT upper(c.country_code) INTO country FROM public.companies c WHERE c.id = _company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown business' USING ERRCODE = 'P0002'; END IF;
  version_id := private.live_plan_version(_plan_code);
  IF version_id IS NULL THEN
    RAISE EXCEPTION 'That plan is not on sale' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.country_price_rows(version_id, country) p
                  WHERE p.billing_interval = _interval AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'That billing period has no price for the business''s country' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO sub FROM public.company_subscriptions s WHERE s.company_id = _company_id;
  paid := sub.provider IN ('stripe', 'razorpay') AND sub.status IN ('active', 'trialing', 'past_due', 'paused');
  IF paid AND sub.plan_code = _plan_code AND sub.billing_interval = _interval THEN
    RAISE EXCEPTION 'The business is already on that plan and billing period' USING ERRCODE = '55000';
  END IF;
  IF nullif(btrim(coalesce(_offer_code, '')), '') IS NOT NULL THEN
    IF paid THEN
      RAISE EXCEPTION 'Promo codes apply to new subscriptions. For a paid subscription, offer the plan change without a code.'
        USING ERRCODE = '55000';
    END IF;
    SELECT * INTO promo FROM public.billing_offers o WHERE upper(o.code) = upper(btrim(_offer_code));
    IF NOT FOUND OR NOT promo.is_active OR promo.kind NOT IN ('percent', 'amount')
       OR (promo.ends_on IS NOT NULL AND promo.ends_on < current_date) THEN
      RAISE EXCEPTION 'Choose an active promo code' USING ERRCODE = '22023';
    END IF;
    IF (promo.company_ids IS NOT NULL AND NOT (_company_id = ANY (promo.company_ids)))
       OR (promo.plan_codes IS NOT NULL AND NOT (_plan_code = ANY (promo.plan_codes)))
       OR (promo.intervals <> 'any' AND promo.intervals <> _interval) THEN
      RAISE EXCEPTION 'That promo code does not apply to this business, plan or billing period' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM billing.commercial_offers o WHERE o.company_id = _company_id
              AND o.status IN ('pending', 'accepted') AND (o.status = 'accepted' OR o.expires_at > now())) THEN
    RAISE EXCEPTION 'The business already has an open offer. Withdraw it first.' USING ERRCODE = '23505';
  END IF;
  -- An expired pending offer is closed so the one-open rule holds.
  UPDATE billing.commercial_offers SET status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Expired',
    updated_at = now()
   WHERE company_id = _company_id AND status = 'pending' AND expires_at <= now();
  INSERT INTO billing.commercial_offers (company_id, plan_code, billing_interval, offer_code, title, message, expires_at,
    from_plan_code, from_interval, created_by)
  VALUES (_company_id, _plan_code, _interval, promo.code, btrim(_title), nullif(btrim(coalesce(_message, '')), ''),
    _expires_at, sub.plan_code, sub.billing_interval, auth.uid())
  RETURNING * INTO v_row;
  PERFORM private.platform_log('offer.created', 'commercial_offer', v_row.id::text, NULL,
    to_jsonb(v_row), why);
  RETURN private.commercial_offer_json(v_row);
END $$;

CREATE FUNCTION public.platform_withdraw_commercial_offer(_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row billing.commercial_offers%ROWTYPE;
  after_row billing.commercial_offers%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO before_row FROM billing.commercial_offers WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR before_row.status NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'Only an open offer can be withdrawn' USING ERRCODE = '55000';
  END IF;
  UPDATE billing.commercial_offers SET status = 'withdrawn', withdrawn_by = auth.uid(), withdrawn_at = now(),
    withdrawn_reason = why, updated_at = now()
   WHERE id = _id RETURNING * INTO after_row;
  PERFORM private.platform_log('offer.withdrawn', 'commercial_offer', _id::text, to_jsonb(before_row),
    to_jsonb(after_row), why);
  RETURN private.commercial_offer_json(after_row);
END $$;

CREATE FUNCTION public.platform_company_offers(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('subscriptions.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('billing.manage'),
    'offers', coalesce((SELECT jsonb_agg(private.commercial_offer_json(o) ORDER BY o.created_at DESC)
                          FROM billing.commercial_offers o WHERE o.company_id = _company_id), '[]'::jsonb),
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name) ORDER BY p.sort_order, p.code)
                         FROM public.billing_plans p WHERE private.live_plan_version(p.code) IS NOT NULL), '[]'::jsonb),
    'promoCodes', coalesce((SELECT jsonb_agg(jsonb_build_object('code', o.code, 'name', o.name) ORDER BY o.code)
                         FROM public.billing_offers o WHERE o.is_active AND o.kind IN ('percent', 'amount')
                           AND (o.ends_on IS NULL OR o.ends_on >= current_date)
                           AND (o.company_ids IS NULL OR _company_id = ANY (o.company_ids))), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------
-- Customer billing administrators
-- ---------------------------------------------------------------------------
-- Offers for one business with the current and proposed price and the feature changes.
CREATE FUNCTION public.billing_company_offers(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  sub public.company_subscriptions%ROWTYPE;
  result jsonb := '[]'::jsonb;
  o billing.commercial_offers%ROWTYPE;
  proposed jsonb;
  current_version uuid;
  item jsonb;
BEGIN
  IF NOT public.has_company_permission(_company_id, 'billing.manage') THEN
    RAISE EXCEPTION 'You do not have permission to manage billing for this organisation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO sub FROM public.company_subscriptions s WHERE s.company_id = _company_id;
  current_version := coalesce(sub.price_version_id, private.live_plan_version(sub.plan_code));
  FOR o IN SELECT * FROM billing.commercial_offers x WHERE x.company_id = _company_id
            ORDER BY x.created_at DESC LIMIT 20 LOOP
    item := private.commercial_offer_json(o);
    IF item ->> 'status' IN ('pending', 'accepted') THEN
      BEGIN
        proposed := CASE WHEN o.offer_code IS NOT NULL
                         THEN public.billing_quote_coupon(_company_id, o.plan_code, o.billing_interval, o.offer_code)
                         ELSE public.billing_checkout_price(_company_id, o.plan_code, o.billing_interval) END;
        item := item || jsonb_build_object('proposed', proposed, 'available', true);
      EXCEPTION WHEN others THEN
        -- The plan or code is no longer available: show why instead of a price.
        item := item || jsonb_build_object('proposed', NULL, 'available', false, 'unavailableReason', SQLERRM);
      END;
      item := item || jsonb_build_object('featureChanges',
        private.plan_feature_changes(current_version, private.live_plan_version(o.plan_code)));
    END IF;
    result := result || jsonb_build_array(item);
  END LOOP;
  RETURN jsonb_build_object(
    'current', CASE WHEN sub.company_id IS NULL THEN NULL ELSE jsonb_build_object(
      'planCode', sub.plan_code, 'planName', (SELECT p.name FROM public.billing_plans p WHERE p.code = sub.plan_code),
      'interval', sub.billing_interval, 'status', sub.status, 'provider', sub.provider,
      'currency', sub.currency, 'amountMinor', sub.unit_amount_minor) END,
    'offers', result);
END $$;

-- Accept or reject. Accepting records authorisation only; payment and plan change happen through
-- the provider, and the offer completes when the provider-confirmed subscription matches it.
CREATE FUNCTION public.billing_decide_commercial_offer(_id uuid, _decision text, _note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row billing.commercial_offers%ROWTYPE;
  after_row billing.commercial_offers%ROWTYPE;
BEGIN
  SELECT * INTO before_row FROM billing.commercial_offers WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_company_permission(before_row.company_id, 'billing.manage') THEN
    RAISE EXCEPTION 'You do not have permission to manage billing for this organisation' USING ERRCODE = '42501';
  END IF;
  IF _decision NOT IN ('accept', 'reject') THEN
    RAISE EXCEPTION 'Choose accept or reject' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(_note, '')) > 1000 THEN
    RAISE EXCEPTION 'Keep the note under 1000 characters' USING ERRCODE = '22023';
  END IF;
  IF before_row.status <> 'pending' THEN
    RAISE EXCEPTION 'This offer is no longer open' USING ERRCODE = '55000';
  END IF;
  IF before_row.expires_at <= now() THEN
    RAISE EXCEPTION 'This offer has expired' USING ERRCODE = '55000';
  END IF;
  UPDATE billing.commercial_offers SET
    status = CASE WHEN _decision = 'accept' THEN 'accepted' ELSE 'rejected' END,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(_note, '')), ''),
    updated_at = now()
   WHERE id = _id RETURNING * INTO after_row;
  PERFORM billing.write_audit(CASE WHEN _decision = 'accept' THEN 'offer.accepted' ELSE 'offer.rejected' END,
    'commercial_offer', _id::text,
    (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = after_row.company_id),
    to_jsonb(before_row), to_jsonb(after_row), coalesce(after_row.decision_note, 'Customer decision'));
  RETURN private.commercial_offer_json(after_row);
END $$;

-- ---------------------------------------------------------------------------
-- Completion from provider-confirmed subscription state
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION billing.complete_commercial_offers() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.provider IN ('stripe', 'razorpay') AND NEW.status IN ('active', 'trialing')
     AND (TG_OP = 'INSERT' OR OLD.plan_code IS DISTINCT FROM NEW.plan_code
          OR OLD.billing_interval IS DISTINCT FROM NEW.billing_interval
          OR OLD.status IS DISTINCT FROM NEW.status OR OLD.provider IS DISTINCT FROM NEW.provider) THEN
    UPDATE billing.commercial_offers SET status = 'completed', completed_at = now(), updated_at = now()
     WHERE company_id = NEW.company_id AND status = 'accepted'
       AND plan_code = NEW.plan_code AND billing_interval = NEW.billing_interval;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing.complete_commercial_offers() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS company_subscriptions_complete_offers ON public.company_subscriptions;
CREATE TRIGGER company_subscriptions_complete_offers
  AFTER INSERT OR UPDATE ON public.company_subscriptions
  FOR EACH ROW EXECUTE FUNCTION billing.complete_commercial_offers();

REVOKE ALL ON FUNCTION public.platform_create_commercial_offer(uuid, text, text, text, text, text, timestamptz, text),
  public.platform_withdraw_commercial_offer(uuid, text), public.platform_company_offers(uuid),
  public.billing_company_offers(uuid), public.billing_decide_commercial_offer(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_create_commercial_offer(uuid, text, text, text, text, text, timestamptz, text),
  public.platform_withdraw_commercial_offer(uuid, text), public.platform_company_offers(uuid),
  public.billing_company_offers(uuid), public.billing_decide_commercial_offer(uuid, text, text) TO authenticated;
