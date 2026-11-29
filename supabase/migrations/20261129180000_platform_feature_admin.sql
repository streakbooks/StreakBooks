-- Controlled plan-feature and rollout administration.
-- Additive: draft-only plan entitlement edits; live rollout changes are audited.
-- Global kill switches remain approval-gated through platform_set_entitlement.

CREATE OR REPLACE FUNCTION public.platform_set_plan_feature(
  _version_id uuid,
  _feature_key text,
  _enabled boolean,
  _limit_value bigint,
  _reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _version public.plan_versions%ROWTYPE;
  _before jsonb;
  _after jsonb;
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF length(trim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Record a reason (at least 3 characters)';
  END IF;
  SELECT * INTO _version FROM public.plan_versions WHERE id = _version_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Plan version not found'; END IF;
  IF _version.status NOT IN ('draft', 'review') THEN
    RAISE EXCEPTION 'Only draft or review plan versions can be edited. Published versions are immutable.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billing_features WHERE key = _feature_key) THEN
    RAISE EXCEPTION 'Unknown feature key';
  END IF;
  IF _limit_value IS NOT NULL AND _limit_value < 0 THEN
    RAISE EXCEPTION 'Limit cannot be negative';
  END IF;

  SELECT to_jsonb(l) INTO _before
  FROM public.plan_version_limits l
  WHERE l.version_id = _version_id AND l.feature_key = _feature_key;

  INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
  VALUES (_version_id, _feature_key, _enabled, _limit_value)
  ON CONFLICT (version_id, feature_key) DO UPDATE
    SET enabled = EXCLUDED.enabled, limit_value = EXCLUDED.limit_value;

  SELECT to_jsonb(l) INTO _after
  FROM public.plan_version_limits l
  WHERE l.version_id = _version_id AND l.feature_key = _feature_key;

  INSERT INTO public.platform_billing_audit
    (actor_user_id, action, plan_code, before_state, after_state, reason)
  VALUES (auth.uid(), 'plan.feature.update', _version.plan_code, coalesce(_before, '{}'::jsonb), _after, trim(_reason));

  RETURN jsonb_build_object('ok', true, 'versionId', _version_id, 'featureKey', _feature_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_set_feature_rollout(
  _feature_key text,
  _mode text,
  _percent integer,
  _allowlist uuid[],
  _target_region text,
  _starts_at timestamptz,
  _ends_at timestamptz,
  _reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _id uuid;
  _before jsonb;
  _after jsonb;
BEGIN
  PERFORM private.require_platform('features.manage');
  IF length(trim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Record a reason (at least 3 characters)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.billing_features WHERE key = _feature_key) THEN
    RAISE EXCEPTION 'Unknown feature key';
  END IF;
  IF _mode NOT IN ('immediate', 'scheduled', 'percentage', 'allowlist', 'internal', 'trial', 'region') THEN
    RAISE EXCEPTION 'Unsupported rollout mode. Global kill switches require the approval workflow.';
  END IF;
  IF coalesce(_percent, 0) NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'Percentage must be between 0 and 100';
  END IF;
  IF _ends_at IS NOT NULL AND _starts_at IS NOT NULL AND _ends_at <= _starts_at THEN
    RAISE EXCEPTION 'Rollout end must be after its start';
  END IF;
  IF _mode = 'region' AND nullif(trim(coalesce(_target_region, '')), '') IS NULL THEN
    RAISE EXCEPTION 'A target region is required';
  END IF;
  IF _mode = 'allowlist' AND coalesce(array_length(_allowlist, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Add at least one organisation to the allowlist';
  END IF;

  SELECT to_jsonb(r) INTO _before FROM public.feature_rollouts r
  WHERE r.feature_key = _feature_key ORDER BY r.created_at DESC LIMIT 1;

  INSERT INTO public.feature_rollouts
    (feature_key, mode, percent, allowlist, target_region, starts_at, ends_at, reason, created_by)
  VALUES
    (_feature_key, _mode, coalesce(_percent, 100), coalesce(_allowlist, '{}'), nullif(trim(_target_region), ''),
     _starts_at, _ends_at, trim(_reason), auth.uid())
  RETURNING id INTO _id;

  SELECT to_jsonb(r) INTO _after FROM public.feature_rollouts r WHERE r.id = _id;
  INSERT INTO public.platform_audit
    (actor_user_id, action, entity_type, entity_id, before_state, after_state, reason)
  VALUES (auth.uid(), 'feature.rollout.set', 'feature_rollout', _id::text,
    coalesce(_before, '{}'::jsonb), _after, trim(_reason));

  RETURN jsonb_build_object('ok', true, 'id', _id);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_set_plan_feature(uuid, text, boolean, bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_set_plan_feature(uuid, text, boolean, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, text) TO authenticated;
