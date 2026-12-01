-- Add-ons that actually change access.
--
-- An add-on is a sellable package of features (and limit increments per unit). Assigning an
-- active add-on to a business makes the single evaluator (public.winning_entitlements) grant its
-- features as source 'addon' (rank 6: above trial and plan, below kill switch, suspension,
-- industry and customer revocations), and adds its limit increments to the plan's limit.
--
-- Catalogue: public.billing_addons gains status, yearly price, quantity, compatible plans,
-- eligible industries and versioning. Existing rows become 'draft' because none of them maps
-- to a feature yet, so nothing is sold or granted until an administrator maps and activates
-- them. billing.addon_features maps add-ons to features. billing.company_addons records
-- assignments (quantity, activation, expiry, cancellation) and is the evaluator's input.
--
-- Functions (each: platform permission + MFA + live session, reason, audit):
--   public.platform_addon_catalogue()                     read (billing.view)
--   public.platform_upsert_addon(payload, version, why)   create/edit (billing.manage)
--   public.platform_assign_addon(company, code, qty, starts, ends, why)
--   public.platform_update_addon_assignment(id, qty, ends, why)
--   public.platform_cancel_addon_assignment(id, why)
--   public.platform_company_addons(company)               read (subscriptions.view)
--   public.billing_company_addons(company)                read for the business's own members
--
-- Evaluator: patched in place from its current definition (the patch refuses to apply if the
-- function text has changed): one extra candidate source and a limit post-pass. With no
-- assignments (production today) every decision is unchanged.
--
-- Rollback:
--   Re-create public.winning_entitlements exactly as in 20261130180000_industries_foundation.sql.
--   DROP FUNCTION public.billing_company_addons(uuid), public.platform_company_addons(uuid),
--     public.platform_cancel_addon_assignment(uuid, text),
--     public.platform_update_addon_assignment(uuid, integer, timestamptz, text),
--     public.platform_assign_addon(uuid, text, integer, timestamptz, timestamptz, text),
--     public.platform_upsert_addon(jsonb, integer, text), public.platform_addon_catalogue();
--   DROP TABLE billing.company_addons, billing.addon_features;
--   ALTER TABLE public.billing_addons DROP COLUMN status, DROP COLUMN yearly_amount_minor,
--     DROP COLUMN max_quantity, DROP COLUMN compatible_plans, DROP COLUMN eligible_industries,
--     DROP COLUMN version, DROP COLUMN updated_at, DROP COLUMN updated_by;

ALTER TABLE public.billing_addons
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'retired')),
  ADD COLUMN IF NOT EXISTS yearly_amount_minor integer CHECK (yearly_amount_minor IS NULL OR yearly_amount_minor >= 0),
  ADD COLUMN IF NOT EXISTS max_quantity integer NOT NULL DEFAULT 1 CHECK (max_quantity BETWEEN 1 AND 10000),
  ADD COLUMN IF NOT EXISTS compatible_plans text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS eligible_industries text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_by uuid;

CREATE TABLE IF NOT EXISTS billing.addon_features (
  addon_code text NOT NULL REFERENCES public.billing_addons(code) ON DELETE CASCADE,
  feature_key text NOT NULL REFERENCES public.billing_features(key) ON DELETE RESTRICT,
  limit_increment bigint CHECK (limit_increment IS NULL OR limit_increment > 0),
  PRIMARY KEY (addon_code, feature_key)
);

CREATE TABLE IF NOT EXISTS billing.company_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  addon_code text NOT NULL REFERENCES public.billing_addons(code) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  source text NOT NULL DEFAULT 'platform' CHECK (source IN ('platform', 'offer', 'provider')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS company_addons_one_active
  ON billing.company_addons (company_id, addon_code) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS company_addons_company ON billing.company_addons (company_id, status);

ALTER TABLE billing.addon_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.company_addons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.addon_features, billing.company_addons FROM PUBLIC, anon, authenticated;
GRANT ALL ON billing.addon_features, billing.company_addons TO service_role;

-- Active means: status active and inside its window.
CREATE OR REPLACE FUNCTION private.addon_assignment_live(_row billing.company_addons) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT _row.status = 'active' AND _row.starts_at <= now() AND (_row.ends_at IS NULL OR _row.ends_at > now());
$$;

CREATE FUNCTION public.platform_addon_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('billing.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('billing.manage'),
    'features', coalesce((SELECT jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'metering', f.metering,
        'category', f.category) ORDER BY f.category, f.label) FROM public.billing_features f), '[]'::jsonb),
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'isActive', p.is_active)
        ORDER BY p.sort_order, p.code) FROM public.billing_plans p), '[]'::jsonb),
    'industries', coalesce((SELECT jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'status', i.status)
        ORDER BY i.name) FROM public.industries i), '[]'::jsonb),
    'currencies', coalesce((SELECT jsonb_agg(c.code::text ORDER BY c.code) FROM billing.currencies c WHERE c.is_active), '[]'::jsonb),
    'addons', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'code', a.code, 'name', a.name, 'description', a.description, 'status', a.status,
        'currency', a.currency::text, 'monthlyAmountMinor', a.amount_minor, 'yearlyAmountMinor', a.yearly_amount_minor,
        'unitLabel', a.unit_label, 'maxQuantity', a.max_quantity, 'selfServe', a.self_serve, 'needsReview', a.needs_review,
        'compatiblePlans', to_jsonb(a.compatible_plans), 'eligibleIndustries', to_jsonb(a.eligible_industries),
        'version', a.version, 'updatedAt', a.updated_at,
        'features', coalesce((SELECT jsonb_agg(jsonb_build_object('featureKey', f.feature_key, 'limitIncrement', f.limit_increment)
                              ORDER BY f.feature_key) FROM billing.addon_features f WHERE f.addon_code = a.code), '[]'::jsonb),
        'activeAssignments', (SELECT count(*) FROM billing.company_addons ca JOIN public.companies c ON c.id = ca.company_id
                               WHERE ca.addon_code = a.code AND NOT c.is_demo AND private.addon_assignment_live(ca)),
        'assignments', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id', ca.id, 'companyId', ca.company_id, 'companyName', c.name, 'quantity', ca.quantity,
            'status', CASE WHEN ca.status = 'cancelled' THEN 'cancelled'
                           WHEN ca.ends_at IS NOT NULL AND ca.ends_at <= now() THEN 'expired'
                           WHEN ca.starts_at > now() THEN 'scheduled' ELSE 'active' END,
            'startsAt', ca.starts_at, 'endsAt', ca.ends_at) ORDER BY ca.created_at DESC)
            FROM (SELECT * FROM billing.company_addons x WHERE x.addon_code = a.code ORDER BY x.created_at DESC LIMIT 100) ca
            JOIN public.companies c ON c.id = ca.company_id), '[]'::jsonb)
      ) ORDER BY a.status, a.name)
      FROM public.billing_addons a), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'entityId', h.entity_id, 'reason', h.reason,
        'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = h.actor_user_id),
        'before', h.before_state, 'after', h.after_state, 'at', h.created_at) ORDER BY h.created_at DESC, h.id DESC)
      FROM (SELECT * FROM public.platform_audit WHERE entity_type IN ('billing_addon', 'company_addon')
             ORDER BY created_at DESC, id DESC LIMIT 300) h), '[]'::jsonb)
  );
END $$;

CREATE FUNCTION public.platform_upsert_addon(_payload jsonb, _expected_version integer, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_code text := lower(btrim(coalesce(_payload ->> 'code', '')));
  v_name text := btrim(coalesce(_payload ->> 'name', ''));
  v_description text := btrim(coalesce(_payload ->> 'description', ''));
  v_status text := coalesce(nullif(_payload ->> 'status', ''), 'draft');
  v_currency text := upper(btrim(coalesce(_payload ->> 'currency', 'USD')));
  v_unit text := btrim(coalesce(_payload ->> 'unitLabel', 'unit'));
  v_monthly integer;
  v_yearly integer;
  v_max integer;
  v_plans text[];
  v_industries text[];
  v_features jsonb := coalesce(_payload -> 'features', '[]'::jsonb);
  v_feature jsonb;
  before_row public.billing_addons%ROWTYPE;
  after_row public.billing_addons%ROWTYPE;
  before_features jsonb;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  IF v_code !~ '^[a-z][a-z0-9_]{1,39}$' THEN
    RAISE EXCEPTION 'Add-on code must be 2-40 lowercase letters, digits or underscores' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 80 OR char_length(v_description) > 500 OR char_length(v_unit) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Name (80), description (500) and unit label (30) are required within their lengths' USING ERRCODE = '22023';
  END IF;
  IF v_status NOT IN ('draft', 'active', 'retired') THEN
    RAISE EXCEPTION 'Unknown add-on status' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.currencies c WHERE c.code = v_currency AND c.is_active) THEN
    RAISE EXCEPTION 'Unknown or inactive currency' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_monthly := (_payload ->> 'monthlyAmountMinor')::integer;
    v_yearly := (_payload ->> 'yearlyAmountMinor')::integer;
    v_max := coalesce((_payload ->> 'maxQuantity')::integer, 1);
    v_plans := ARRAY(SELECT jsonb_array_elements_text(coalesce(_payload -> 'compatiblePlans', '[]'::jsonb)));
    v_industries := ARRAY(SELECT jsonb_array_elements_text(coalesce(_payload -> 'eligibleIndustries', '[]'::jsonb)));
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value THEN
    RAISE EXCEPTION 'Prices and quantity must be whole numbers; plans and industries must be lists of codes' USING ERRCODE = '22023';
  END;
  IF v_monthly IS NULL OR v_monthly < 0 OR (v_yearly IS NOT NULL AND v_yearly < 0) OR v_max NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Enter a monthly price (0 or more, in minor units) and a maximum quantity of 1-10000' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_plans) p WHERE NOT EXISTS (SELECT 1 FROM public.billing_plans bp WHERE bp.code = p)) THEN
    RAISE EXCEPTION 'Unknown compatible plan' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_industries) i WHERE NOT EXISTS (SELECT 1 FROM public.industries x WHERE x.code = i)) THEN
    RAISE EXCEPTION 'Unknown eligible industry' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_features) <> 'array' OR jsonb_array_length(v_features) > 50 THEN
    RAISE EXCEPTION 'Features must be a list of up to 50 entries' USING ERRCODE = '22023';
  END IF;
  FOR v_feature IN SELECT value FROM jsonb_array_elements(v_features) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.billing_features f WHERE f.key = v_feature ->> 'featureKey') THEN
      RAISE EXCEPTION 'Unknown feature %', coalesce(v_feature ->> 'featureKey', '(missing)') USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_feature -> 'limitIncrement') NOT IN ('null', 'number') AND v_feature ? 'limitIncrement'
       OR (jsonb_typeof(v_feature -> 'limitIncrement') = 'number' AND (v_feature ->> 'limitIncrement')::numeric <= 0) THEN
      RAISE EXCEPTION 'The limit increment for % must be a positive whole number or empty', v_feature ->> 'featureKey' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT x ->> 'featureKey') FROM jsonb_array_elements(v_features) x) <> jsonb_array_length(v_features) THEN
    RAISE EXCEPTION 'Each feature can appear once' USING ERRCODE = '22023';
  END IF;
  IF v_status = 'active' AND jsonb_array_length(v_features) = 0 THEN
    RAISE EXCEPTION 'An active add-on must unlock at least one feature' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO before_row FROM public.billing_addons WHERE code = v_code FOR UPDATE;
  IF FOUND THEN
    IF _expected_version IS DISTINCT FROM before_row.version THEN
      RAISE EXCEPTION 'This add-on changed since you opened it. Reload and try again.' USING ERRCODE = '40001';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('featureKey', f.feature_key, 'limitIncrement', f.limit_increment)
      ORDER BY f.feature_key), '[]'::jsonb) INTO before_features FROM billing.addon_features f WHERE f.addon_code = v_code;
    UPDATE public.billing_addons SET name = v_name, description = v_description, status = v_status, currency = v_currency,
      amount_minor = v_monthly, yearly_amount_minor = v_yearly, unit_label = v_unit, max_quantity = v_max,
      compatible_plans = v_plans, eligible_industries = v_industries, version = version + 1, updated_at = now(),
      updated_by = auth.uid()
     WHERE code = v_code RETURNING * INTO after_row;
  ELSE
    IF _expected_version IS NOT NULL THEN
      RAISE EXCEPTION 'Add-on not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.billing_addons (code, name, description, currency, amount_minor, unit_label, self_serve, needs_review,
      status, yearly_amount_minor, max_quantity, compatible_plans, eligible_industries, updated_by)
    VALUES (v_code, v_name, v_description, v_currency, v_monthly, v_unit, false, false, v_status, v_yearly, v_max,
      v_plans, v_industries, auth.uid())
    RETURNING * INTO after_row;
  END IF;
  DELETE FROM billing.addon_features WHERE addon_code = v_code;
  INSERT INTO billing.addon_features (addon_code, feature_key, limit_increment)
  SELECT v_code, x ->> 'featureKey', CASE WHEN jsonb_typeof(x -> 'limitIncrement') = 'number' THEN (x ->> 'limitIncrement')::bigint END
    FROM jsonb_array_elements(v_features) x;
  PERFORM private.platform_log(CASE WHEN before_row.code IS NULL THEN 'addon.created' ELSE 'addon.updated' END,
    'billing_addon', v_code,
    CASE WHEN before_row.code IS NULL THEN NULL ELSE to_jsonb(before_row) || jsonb_build_object('features', before_features) END,
    to_jsonb(after_row) || jsonb_build_object('features', v_features), why);
  RETURN jsonb_build_object('code', v_code, 'version', after_row.version);
END $$;

-- Shared assignment checks: add-on on sale, plan compatibility, industry eligibility and the
-- add-on's feature requirements against what the business already has.
CREATE OR REPLACE FUNCTION private.addon_assignment_check(_company_id uuid, _addon public.billing_addons, _quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  sub public.company_subscriptions%ROWTYPE;
  industry text;
  current jsonb;
  missing text;
BEGIN
  IF _addon.code IS NULL THEN RAISE EXCEPTION 'Unknown add-on' USING ERRCODE = 'P0002'; END IF;
  IF _addon.status <> 'active' THEN
    RAISE EXCEPTION 'Only an active add-on can be assigned' USING ERRCODE = '55000';
  END IF;
  IF _quantity IS NULL OR _quantity < 1 OR _quantity > _addon.max_quantity THEN
    RAISE EXCEPTION 'Quantity must be between 1 and %', _addon.max_quantity USING ERRCODE = '22023';
  END IF;
  SELECT c.industry_code INTO industry FROM public.companies c WHERE c.id = _company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown company' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO sub FROM public.company_subscriptions s WHERE s.company_id = _company_id;
  IF cardinality(_addon.compatible_plans) > 0 AND (sub.plan_code IS NULL OR NOT sub.plan_code = ANY (_addon.compatible_plans)) THEN
    RAISE EXCEPTION 'This add-on is not available on the business''s plan' USING ERRCODE = '23514';
  END IF;
  IF cardinality(_addon.eligible_industries) > 0 AND NOT industry = ANY (_addon.eligible_industries) THEN
    RAISE EXCEPTION 'This add-on is not available for the business''s industry' USING ERRCODE = '23514';
  END IF;
  -- Requirements of the add-on's features must be met by the add-on itself or current access.
  current := public.winning_entitlements(_company_id, NULL);
  SELECT string_agg(DISTINCT d.feature_key || ' requires ' || d.other_key, '; ') INTO missing
    FROM billing.addon_features af
    JOIN public.feature_dependencies d ON d.feature_key = af.feature_key AND d.kind = 'requires'
   WHERE af.addon_code = _addon.code
     AND NOT EXISTS (SELECT 1 FROM billing.addon_features o WHERE o.addon_code = _addon.code AND o.feature_key = d.other_key)
     AND coalesce((current -> d.other_key ->> 'allowed')::boolean, false) IS NOT TRUE;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'The business is missing a required feature: %', missing USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION public.platform_assign_addon(_company_id uuid, _addon_code text, _quantity integer,
  _starts_at timestamptz, _ends_at timestamptz, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  addon public.billing_addons%ROWTYPE;
  v_row billing.company_addons%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
  starts timestamptz := coalesce(_starts_at, now());
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  IF _ends_at IS NOT NULL AND (_ends_at <= starts OR _ends_at <= now()) THEN
    RAISE EXCEPTION 'The end date must be after the start and in the future' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO addon FROM public.billing_addons WHERE code = _addon_code;
  PERFORM private.addon_assignment_check(_company_id, addon, _quantity);
  IF EXISTS (SELECT 1 FROM billing.company_addons ca WHERE ca.company_id = _company_id AND ca.addon_code = _addon_code
              AND ca.status = 'active' AND (ca.ends_at IS NULL OR ca.ends_at > now())) THEN
    RAISE EXCEPTION 'The business already has this add-on. Change its quantity or end date instead.' USING ERRCODE = '23505';
  END IF;
  -- An expired assignment is closed so the one-active rule holds.
  UPDATE billing.company_addons SET status = 'cancelled', cancelled_at = now(), updated_at = now()
   WHERE company_id = _company_id AND addon_code = _addon_code AND status = 'active';
  INSERT INTO billing.company_addons (company_id, addon_code, quantity, starts_at, ends_at, source, reason, created_by)
  VALUES (_company_id, _addon_code, _quantity, starts, _ends_at, 'platform', why, auth.uid())
  RETURNING * INTO v_row;
  PERFORM private.platform_log('addon.assigned', 'company_addon', v_row.id::text, NULL,
    to_jsonb(v_row) || jsonb_build_object('companyId', _company_id), why);
  RETURN jsonb_build_object('id', v_row.id, 'addonCode', v_row.addon_code, 'quantity', v_row.quantity,
    'startsAt', v_row.starts_at, 'endsAt', v_row.ends_at);
END $$;

CREATE FUNCTION public.platform_update_addon_assignment(_id uuid, _quantity integer, _ends_at timestamptz, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row billing.company_addons%ROWTYPE;
  after_row billing.company_addons%ROWTYPE;
  addon public.billing_addons%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO before_row FROM billing.company_addons WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR before_row.status <> 'active' THEN
    RAISE EXCEPTION 'No active add-on assignment' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO addon FROM public.billing_addons WHERE code = before_row.addon_code;
  IF _quantity IS NULL OR _quantity < 1 OR _quantity > addon.max_quantity THEN
    RAISE EXCEPTION 'Quantity must be between 1 and %', addon.max_quantity USING ERRCODE = '22023';
  END IF;
  IF _ends_at IS NOT NULL AND (_ends_at <= before_row.starts_at OR _ends_at <= now()) THEN
    RAISE EXCEPTION 'The end date must be after the start and in the future' USING ERRCODE = '22023';
  END IF;
  UPDATE billing.company_addons SET quantity = _quantity, ends_at = _ends_at, updated_at = now()
   WHERE id = _id RETURNING * INTO after_row;
  PERFORM private.platform_log('addon.assignment_updated', 'company_addon', _id::text, to_jsonb(before_row),
    to_jsonb(after_row) || jsonb_build_object('companyId', after_row.company_id), why);
  RETURN jsonb_build_object('id', _id, 'quantity', after_row.quantity, 'endsAt', after_row.ends_at);
END $$;

CREATE FUNCTION public.platform_cancel_addon_assignment(_id uuid, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row billing.company_addons%ROWTYPE;
  after_row billing.company_addons%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO before_row FROM billing.company_addons WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR before_row.status <> 'active' THEN
    RAISE EXCEPTION 'No active add-on assignment' USING ERRCODE = 'P0002';
  END IF;
  UPDATE billing.company_addons SET status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), updated_at = now()
   WHERE id = _id RETURNING * INTO after_row;
  PERFORM private.platform_log('addon.cancelled', 'company_addon', _id::text, to_jsonb(before_row),
    to_jsonb(after_row) || jsonb_build_object('companyId', after_row.company_id), why);
  RETURN jsonb_build_object('id', _id, 'status', 'cancelled');
END $$;

CREATE OR REPLACE FUNCTION private.company_addons_json(_company_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', ca.id, 'addonCode', ca.addon_code, 'name', a.name, 'quantity', ca.quantity, 'unitLabel', a.unit_label,
    'status', CASE WHEN ca.status = 'cancelled' THEN 'cancelled'
                   WHEN ca.ends_at IS NOT NULL AND ca.ends_at <= now() THEN 'expired'
                   WHEN ca.starts_at > now() THEN 'scheduled' ELSE 'active' END,
    'startsAt', ca.starts_at, 'endsAt', ca.ends_at, 'source', ca.source, 'reason', ca.reason,
    'cancelledAt', ca.cancelled_at, 'createdAt', ca.created_at,
    'currency', a.currency::text, 'monthlyAmountMinor', a.amount_minor,
    'features', coalesce((SELECT jsonb_agg(jsonb_build_object('featureKey', f.feature_key, 'limitIncrement', f.limit_increment)
                          ORDER BY f.feature_key) FROM billing.addon_features f WHERE f.addon_code = ca.addon_code), '[]'::jsonb))
    ORDER BY ca.created_at DESC), '[]'::jsonb)
  FROM billing.company_addons ca JOIN public.billing_addons a ON a.code = ca.addon_code
  WHERE ca.company_id = _company_id;
$$;
REVOKE ALL ON FUNCTION private.company_addons_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.addon_assignment_check(uuid, public.billing_addons, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.addon_assignment_live(billing.company_addons) FROM PUBLIC, anon;

CREATE FUNCTION public.platform_company_addons(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('subscriptions.view');
  RETURN jsonb_build_object(
    'business', (SELECT jsonb_build_object('planCode', s.plan_code, 'industryCode', c.industry_code)
                   FROM public.companies c LEFT JOIN public.company_subscriptions s ON s.company_id = c.id
                  WHERE c.id = _company_id),
    'assignments', private.company_addons_json(_company_id),
    'available', coalesce((SELECT jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'maxQuantity', a.max_quantity,
        'unitLabel', a.unit_label, 'currency', a.currency::text, 'monthlyAmountMinor', a.amount_minor,
        'compatiblePlans', to_jsonb(a.compatible_plans), 'eligibleIndustries', to_jsonb(a.eligible_industries)) ORDER BY a.name)
      FROM public.billing_addons a WHERE a.status = 'active'), '[]'::jsonb),
    'canManage', private.platform_can('billing.manage'));
END $$;

-- A business's own members see their add-ons (read only).
CREATE FUNCTION public.billing_company_addons(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_company_member(_company_id) THEN
    RAISE EXCEPTION 'You do not have access to that organisation.' USING ERRCODE = '42501';
  END IF;
  RETURN private.company_addons_json(_company_id);
END $$;

REVOKE ALL ON FUNCTION public.platform_addon_catalogue(), public.platform_upsert_addon(jsonb, integer, text),
  public.platform_assign_addon(uuid, text, integer, timestamptz, timestamptz, text),
  public.platform_update_addon_assignment(uuid, integer, timestamptz, text),
  public.platform_cancel_addon_assignment(uuid, text), public.platform_company_addons(uuid),
  public.billing_company_addons(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_addon_catalogue(), public.platform_upsert_addon(jsonb, integer, text),
  public.platform_assign_addon(uuid, text, integer, timestamptz, timestamptz, text),
  public.platform_update_addon_assignment(uuid, integer, timestamptz, text),
  public.platform_cancel_addon_assignment(uuid, text), public.platform_company_addons(uuid),
  public.billing_company_addons(uuid) TO authenticated;

-- Evaluator: add-on candidates (rank 6) and additive add-on limits.
DO $patch$
DECLARE
  d text := pg_get_functiondef('public.winning_entitlements(uuid,uuid)'::regprocedure);
  m_decl text := E'  _decision jsonb;\nBEGIN';
  m_candidates text := E'      UNION ALL\n      SELECT f.feature_key, ''deny'', ''industry'', ''business'',';
  m_post text := E'  SELECT c.country_code INTO _region FROM public.companies c WHERE c.id = _company_id;';
BEGIN
  IF position('billing.company_addons' IN d) > 0 THEN RETURN; END IF; -- already patched
  IF position(m_decl IN d) = 0 OR position(m_candidates IN d) = 0 OR position(m_post IN d) = 0 THEN
    RAISE EXCEPTION 'winning_entitlements has changed; the add-on patch was not applied';
  END IF;
  d := replace(d, m_decl, E'  _decision jsonb;\n  _addon record;\n  _plan_on boolean;\n  _plan_limit bigint;\nBEGIN');
  d := replace(d, m_candidates, E'      UNION ALL\n'
    || E'      SELECT af.feature_key, ''allow'', ''addon'', ''business'',\n'
    || E'        ''Included in the '' || ad.name || '' add-on.'', NULL::bigint,\n'
    || E'        6, 2\n'
    || E'      FROM billing.company_addons ca\n'
    || E'      JOIN public.billing_addons ad ON ad.code = ca.addon_code\n'
    || E'      JOIN billing.addon_features af ON af.addon_code = ca.addon_code\n'
    || E'      WHERE ca.company_id = _company_id AND ca.status = ''active''\n'
    || E'        AND ca.starts_at <= now() AND (ca.ends_at IS NULL OR ca.ends_at > now())\n'
    || m_candidates);
  d := replace(d, m_post,
       E'  -- Add-on limit increments add to the plan''s limit; an unlimited plan stays unlimited.\n'
    || E'  FOR _addon IN\n'
    || E'    SELECT af.feature_key, sum(af.limit_increment * ca.quantity)::bigint AS extra\n'
    || E'      FROM billing.company_addons ca JOIN billing.addon_features af ON af.addon_code = ca.addon_code\n'
    || E'     WHERE ca.company_id = _company_id AND ca.status = ''active'' AND ca.starts_at <= now()\n'
    || E'       AND (ca.ends_at IS NULL OR ca.ends_at > now()) AND af.limit_increment IS NOT NULL\n'
    || E'     GROUP BY af.feature_key\n'
    || E'  LOOP\n'
    || E'    _decision := _result -> _addon.feature_key;\n'
    || E'    IF _decision IS NULL OR (_decision ->> ''allowed'') IS DISTINCT FROM ''true''\n'
    || E'       OR (_decision ->> ''source'') NOT IN (''addon'', ''plan'', ''default'') THEN CONTINUE; END IF;\n'
    || E'    _plan_on := NULL; _plan_limit := NULL;\n'
    || E'    SELECT l.enabled, l.limit_value INTO _plan_on, _plan_limit FROM public.plan_version_limits l\n'
    || E'     WHERE l.version_id = _version AND l.feature_key = _addon.feature_key;\n'
    || E'    IF _plan_on IS NULL THEN\n'
    || E'      SELECT f.default_enabled INTO _plan_on FROM public.billing_features f WHERE f.key = _addon.feature_key;\n'
    || E'    END IF;\n'
    || E'    IF coalesce(_plan_on, false) AND _plan_limit IS NULL THEN CONTINUE; END IF;\n'
    || E'    _result := jsonb_set(_result, ARRAY[_addon.feature_key, ''limit''],\n'
    || E'      to_jsonb(CASE WHEN coalesce(_plan_on, false) THEN _plan_limit ELSE 0 END + _addon.extra));\n'
    || E'  END LOOP;\n\n'
    || m_post);
  EXECUTE d;
END
$patch$;
