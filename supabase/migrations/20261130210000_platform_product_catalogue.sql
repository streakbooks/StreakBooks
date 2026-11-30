-- Product catalogue: one read model for Platform Admin and server-side dependency validation
-- for industry feature eligibility.
--
--   private.industry_dependency_issues(code)  features eligible for an industry that require
--                                             a feature the industry marks ineligible.
--   public.platform_set_industry_features     same function as 20261130180000, plus: refuses
--                                             (23514) a change that leaves such a combination,
--                                             so an industry package can never break a
--                                             feature dependency. Signature, grants and audit
--                                             are unchanged.
--   public.platform_product_catalogue()       read-only (features.view): industries with
--                                             customer and subscription counts, eligibility
--                                             rules, open dependency issues and industry audit
--                                             history, plus the feature dependency graph.
--
-- No data is modified and the entitlement evaluator (winning_entitlements) is not changed.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.platform_product_catalogue();
--   Re-create public.platform_set_industry_features exactly as in 20261130180000 (no _issues check).
--   DROP FUNCTION IF EXISTS private.industry_dependency_issues(text);

CREATE FUNCTION private.industry_dependency_issues(_industry_code text) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'featureKey', d.feature_key, 'featureLabel', fa.label,
           'requiresKey', d.other_key, 'requiresLabel', fb.label)
           ORDER BY d.feature_key, d.other_key), '[]'::jsonb)
    FROM public.feature_dependencies d
    JOIN public.billing_features fa ON fa.key = d.feature_key
    JOIN public.billing_features fb ON fb.key = d.other_key
   WHERE d.kind = 'requires'
     AND NOT EXISTS (SELECT 1 FROM public.industry_features x
                      WHERE x.industry_code = _industry_code AND x.feature_key = d.feature_key AND NOT x.eligible)
     AND EXISTS (SELECT 1 FROM public.industry_features y
                  WHERE y.industry_code = _industry_code AND y.feature_key = d.other_key AND NOT y.eligible);
$$;
REVOKE ALL ON FUNCTION private.industry_dependency_issues(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.platform_set_industry_features(
  _industry_code text, _changes jsonb, _expected_version integer, _reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _ind public.industries;
  _c jsonb;
  _key text;
  _before jsonb;
  _after jsonb;
  _n integer := 0;
  _issues jsonb;
BEGIN
  PERFORM private.require_platform('features.manage');
  PERFORM private.platform_rate_limit();
  SELECT * INTO _ind FROM public.industries WHERE code = _industry_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Industry not found' USING ERRCODE = 'P0002'; END IF;
  IF _expected_version IS DISTINCT FROM _ind.version THEN
    RAISE EXCEPTION 'This industry changed since you opened it. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  IF _industry_code = 'general_business' THEN
    RAISE EXCEPTION 'The general business industry keeps every feature eligible' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(_changes) <> 'array' OR jsonb_array_length(_changes) = 0 OR jsonb_array_length(_changes) > 100 THEN
    RAISE EXCEPTION 'Send between 1 and 100 changes' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(jsonb_object_agg(feature_key, eligible), '{}'::jsonb) INTO _before
  FROM public.industry_features WHERE industry_code = _industry_code;
  FOR _c IN SELECT value FROM jsonb_array_elements(_changes) LOOP
    _key := _c->>'featureKey';
    IF NOT EXISTS (SELECT 1 FROM public.billing_features WHERE key = _key) THEN
      RAISE EXCEPTION 'Unknown feature %', _key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(_c->'eligible') = 'null' OR NOT (_c ? 'eligible') THEN
      DELETE FROM public.industry_features WHERE industry_code = _industry_code AND feature_key = _key;
    ELSIF jsonb_typeof(_c->'eligible') = 'boolean' THEN
      INSERT INTO public.industry_features (industry_code, feature_key, eligible)
      VALUES (_industry_code, _key, (_c->>'eligible')::boolean)
      ON CONFLICT (industry_code, feature_key) DO UPDATE SET eligible = excluded.eligible, updated_at = now();
    ELSE
      RAISE EXCEPTION 'eligible must be true, false or null for %', _key USING ERRCODE = '22023';
    END IF;
    _n := _n + 1;
  END LOOP;
  UPDATE public.industries SET version = version + 1, updated_at = now(), updated_by = auth.uid()
  WHERE code = _industry_code RETURNING * INTO _ind;
  SELECT COALESCE(jsonb_object_agg(feature_key, eligible), '{}'::jsonb) INTO _after
  FROM public.industry_features WHERE industry_code = _industry_code;
  -- Refuse combinations where an eligible feature requires one that is not eligible.
  _issues := private.industry_dependency_issues(_industry_code);
  IF jsonb_array_length(_issues) > 0 THEN
    RAISE EXCEPTION '% requires %, which is not eligible for this industry. Make both eligible or both ineligible.',
      _issues -> 0 ->> 'featureLabel', _issues -> 0 ->> 'requiresLabel' USING ERRCODE = '23514';
  END IF;
  PERFORM private.platform_log('industry.features_set', 'industry', _industry_code, _before, _after, _reason);
  RETURN jsonb_build_object('code', _industry_code, 'version', _ind.version, 'changed', _n);
END;
$$;

CREATE FUNCTION public.platform_product_catalogue() RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.require_platform('features.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('features.manage'),
    'industries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'code', i.code,
        'name', i.name,
        'description', i.description,
        'status', i.status,
        'sortOrder', i.sort_order,
        'defaultSettings', i.default_settings,
        'version', i.version,
        'createdAt', i.created_at,
        'updatedAt', i.updated_at,
        'updatedBy', (SELECT p.full_name FROM public.profiles p WHERE p.id = i.updated_by),
        'customers', (SELECT count(*) FROM public.companies c WHERE c.industry_code = i.code AND NOT c.is_demo),
        'activeSubscriptions', (SELECT count(*) FROM public.companies c
                                  JOIN public.company_subscriptions s ON s.company_id = c.id
                                 WHERE c.industry_code = i.code AND NOT c.is_demo
                                   AND s.status IN ('trialing', 'active', 'past_due', 'complimentary')),
        'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('featureKey', f.feature_key, 'eligible', f.eligible,
                             'updatedAt', f.updated_at) ORDER BY f.feature_key)
                             FROM public.industry_features f WHERE f.industry_code = i.code), '[]'::jsonb),
        'dependencyIssues', private.industry_dependency_issues(i.code)
      ) ORDER BY i.sort_order, i.code)
      FROM public.industries i
    ), '[]'::jsonb),
    'dependencies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('featureKey', d.feature_key, 'otherKey', d.other_key, 'kind', d.kind)
        ORDER BY d.feature_key, d.other_key)
      FROM public.feature_dependencies d
    ), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'action', a.action, 'entityId', a.entity_id, 'reason', a.reason,
        'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.actor_user_id),
        'before', a.before_state, 'after', a.after_state, 'at', a.created_at) ORDER BY a.created_at DESC, a.id DESC)
      FROM (SELECT * FROM public.platform_audit WHERE entity_type = 'industry'
             ORDER BY created_at DESC, id DESC LIMIT 200) a
    ), '[]'::jsonb)
  );
END
$$;
REVOKE ALL ON FUNCTION public.platform_product_catalogue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_product_catalogue() TO authenticated;
