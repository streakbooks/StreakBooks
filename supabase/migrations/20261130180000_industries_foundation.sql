-- Industries foundation (roadmap slice 3.1).
--
-- Adds an industry model owned by Platform Administration and makes industry eligibility one more
-- input of the single entitlement evaluator, public.winning_entitlements():
--   rank 1 kill switch > 2 suspension > 3 industry ineligibility (new) > 4 revoke > 5 grant
--   > 6 add-on > 7 trial > 8 plan > 9 catalogue default.
-- Industry ineligibility cannot be overridden by a customer grant; change the industry package.
-- A missing industry_features row means "eligible", and every existing company is placed in
-- 'general_business' (no rows), so no current customer's access changes.
--
-- Writes: platform owners (features.manage) edit industries through audited RPCs with a reason;
-- company owners/admins choose their company's industry through set_company_industry (active
-- industries only, audited). companies.industry_code cannot be changed by a direct UPDATE.
--
-- Rollback (verified on a disposable replay):
--   DROP FUNCTION IF EXISTS public.set_company_industry(uuid, text);
--   DROP FUNCTION IF EXISTS public.platform_set_industry_features(text, jsonb, integer, text);
--   DROP FUNCTION IF EXISTS public.platform_upsert_industry(jsonb, integer, text);
--   DROP TRIGGER IF EXISTS companies_industry_guard ON public.companies;
--   DROP FUNCTION IF EXISTS private.companies_industry_guard();
--   re-create public.winning_entitlements(uuid, uuid) as before (ranks 1..8, no industry source);
--   DROP POLICY IF EXISTS industries_read ON public.industries;
--   ALTER TABLE public.companies DROP COLUMN IF EXISTS industry_code;
--   DROP TABLE IF EXISTS public.industry_features;
--   DROP TABLE IF EXISTS public.industries;

CREATE TABLE IF NOT EXISTS public.industries (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  sort_order integer NOT NULL DEFAULT 100,
  default_settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(default_settings) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.industry_features (
  industry_code text NOT NULL REFERENCES public.industries(code) ON DELETE CASCADE,
  feature_key text NOT NULL REFERENCES public.billing_features(key) ON DELETE CASCADE,
  eligible boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (industry_code, feature_key)
);

INSERT INTO public.industries (code, name, description, status, sort_order) VALUES
  ('general_business', 'General business', 'Every module is available, subject to plan and add-ons.', 'active', 0),
  ('education', 'Education', NULL, 'draft', 10),
  ('real_estate', 'Real estate & property', NULL, 'draft', 20),
  ('gym_fitness', 'Gym & fitness', NULL, 'draft', 30),
  ('retail', 'Retail', NULL, 'draft', 40),
  ('hospitality', 'Hospitality', NULL, 'draft', 50),
  ('professional_services', 'Professional services', NULL, 'draft', 60),
  ('manufacturing', 'Manufacturing', NULL, 'draft', 70)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS industry_code text NOT NULL DEFAULT 'general_business'
  REFERENCES public.industries(code);

ALTER TABLE public.industries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.industry_features ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS industries_read ON public.industries;
CREATE POLICY industries_read ON public.industries FOR SELECT TO authenticated
  USING (status = 'active' OR public.platform_role() IS NOT NULL
         OR EXISTS (SELECT 1 FROM public.companies c WHERE c.industry_code = industries.code AND public.is_company_member(c.id)));
DROP POLICY IF EXISTS industry_features_read ON public.industry_features;
CREATE POLICY industry_features_read ON public.industry_features FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.industries, public.industry_features FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.industries, public.industry_features TO authenticated;
GRANT ALL ON public.industries, public.industry_features TO service_role;

-- companies.industry_code changes only through set_company_industry (or trusted setup).
CREATE OR REPLACE FUNCTION private.companies_industry_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.industry_code IS DISTINCT FROM OLD.industry_code
     AND current_setting('streakbooks.industry_change', true) IS DISTINCT FROM 'on'
     AND current_setting('linkbooks.trusted', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Change the industry from Settings (set_company_industry)' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.companies_industry_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS companies_industry_guard ON public.companies;
CREATE TRIGGER companies_industry_guard BEFORE UPDATE OF industry_code ON public.companies
  FOR EACH ROW EXECUTE FUNCTION private.companies_industry_guard();

CREATE OR REPLACE FUNCTION public.platform_upsert_industry(_payload jsonb, _expected_version integer, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _code text := lower(btrim(COALESCE(_payload->>'code', '')));
  _before public.industries;
  _row public.industries;
  _status text := COALESCE(NULLIF(_payload->>'status', ''), 'draft');
BEGIN
  PERFORM private.require_platform('features.manage');
  PERFORM private.platform_rate_limit();
  IF _code !~ '^[a-z][a-z0-9_]{1,39}$' THEN
    RAISE EXCEPTION 'Industry code must be 2-40 lowercase letters, digits or underscores' USING ERRCODE = '22023';
  END IF;
  IF _status NOT IN ('draft', 'active', 'retired') THEN RAISE EXCEPTION 'Unknown industry status' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(COALESCE(_payload->'default_settings', '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Default settings must be an object' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _before FROM public.industries WHERE code = _code FOR UPDATE;
  IF FOUND THEN
    IF _expected_version IS DISTINCT FROM _before.version THEN
      RAISE EXCEPTION 'This industry changed since you opened it. Reload and try again.' USING ERRCODE = '40001';
    END IF;
    IF _code = 'general_business' AND _status <> 'active' THEN
      RAISE EXCEPTION 'The general business industry must stay active' USING ERRCODE = '55000';
    END IF;
    IF _status = 'retired' AND EXISTS (SELECT 1 FROM public.companies WHERE industry_code = _code) THEN
      RAISE EXCEPTION 'Move every company out of this industry before retiring it' USING ERRCODE = '55000';
    END IF;
    UPDATE public.industries SET
      name = COALESCE(NULLIF(btrim(_payload->>'name'), ''), name),
      description = NULLIF(btrim(COALESCE(_payload->>'description', '')), ''),
      status = _status,
      sort_order = COALESCE((_payload->>'sort_order')::integer, sort_order),
      default_settings = COALESCE(_payload->'default_settings', default_settings),
      version = version + 1, updated_at = now(), updated_by = auth.uid()
    WHERE code = _code RETURNING * INTO _row;
  ELSE
    INSERT INTO public.industries (code, name, description, status, sort_order, default_settings, updated_by)
    VALUES (_code, btrim(COALESCE(_payload->>'name', '')), NULLIF(btrim(COALESCE(_payload->>'description', '')), ''),
      _status, COALESCE((_payload->>'sort_order')::integer, 100), COALESCE(_payload->'default_settings', '{}'::jsonb), auth.uid())
    RETURNING * INTO _row;
  END IF;
  PERFORM private.platform_log(CASE WHEN _before.code IS NULL THEN 'industry.created' ELSE 'industry.updated' END,
    'industry', _code, to_jsonb(_before), to_jsonb(_row), _reason);
  RETURN jsonb_build_object('code', _row.code, 'version', _row.version);
END;
$$;

-- Changes: [{"featureKey": "...", "eligible": true|false|null}] (null removes the row = eligible).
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
  PERFORM private.platform_log('industry.features_set', 'industry', _industry_code, _before, _after, _reason);
  RETURN jsonb_build_object('code', _industry_code, 'version', _ind.version, 'changed', _n);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_company_industry(_company_id uuid, _industry_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _old text;
BEGIN
  IF NOT public.has_company_role(_company_id, ARRAY['owner', 'admin']::public.company_role[]) THEN
    RAISE EXCEPTION 'Only an owner or admin can change the industry' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.industries WHERE code = _industry_code AND status = 'active') THEN
    RAISE EXCEPTION 'Choose an available industry' USING ERRCODE = '22023';
  END IF;
  SELECT industry_code INTO _old FROM public.companies WHERE id = _company_id FOR UPDATE;
  IF _old IS NOT DISTINCT FROM _industry_code THEN
    RETURN jsonb_build_object('industryCode', _industry_code, 'changed', false);
  END IF;
  PERFORM set_config('streakbooks.industry_change', 'on', true);
  UPDATE public.companies SET industry_code = _industry_code WHERE id = _company_id;
  PERFORM set_config('streakbooks.industry_change', 'off', true);
  INSERT INTO public.audit_events (company_id, actor_user_id, action, entity_type, entity_id, details)
  VALUES (_company_id, auth.uid(), 'company.industry_changed', 'company', _company_id,
    jsonb_build_object('from', _old, 'to', _industry_code));
  RETURN jsonb_build_object('industryCode', _industry_code, 'changed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_upsert_industry(jsonb, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_industry_features(text, jsonb, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_company_industry(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_upsert_industry(jsonb, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_set_industry_features(text, jsonb, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_company_industry(uuid, text) TO authenticated, service_role;

-- The single evaluator, with industry eligibility at rank 3 (body otherwise unchanged).
CREATE OR REPLACE FUNCTION public.winning_entitlements(_company_id uuid, _user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _plan text;
  _version uuid;
  _result jsonb;
  _region text;
  _trialing boolean;
  _patch record;
  _roll public.feature_rollouts%ROWTYPE;
  _decision jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_company_member(_company_id) AND public.platform_role() IS NULL THEN
    RAISE EXCEPTION 'You do not have access to that organisation.';
  END IF;
  SELECT plan_code, price_version_id INTO _plan, _version
  FROM public.company_subscriptions WHERE company_id = _company_id;
  IF _version IS NULL AND _plan IS NOT NULL THEN
    SELECT id INTO _version FROM public.plan_versions
    WHERE plan_code = _plan AND status = 'published'
    ORDER BY version_no DESC LIMIT 1;
  END IF;
  SELECT coalesce(jsonb_object_agg(feature_key, jsonb_build_object(
    'allowed', effect = 'allow',
    'source', source,
    'scope', scope,
    'reason', reason,
    'limit', limit_value
  )), '{}'::jsonb)
  INTO _result
  FROM (
    SELECT DISTINCT ON (feature_key)
      feature_key, effect, source, scope, reason, limit_value
    FROM (
      SELECT o.feature_key, o.effect, o.source, o.scope, o.reason, o.limit_value,
        CASE o.source
          WHEN 'kill_switch' THEN 1 WHEN 'suspension' THEN 2 WHEN 'revoke' THEN 4
          WHEN 'grant' THEN 5 WHEN 'addon' THEN 6 WHEN 'trial' THEN 7 WHEN 'plan' THEN 8 ELSE 9
        END AS source_rank,
        CASE o.scope
          WHEN 'user' THEN 1 WHEN 'business' THEN 2 WHEN 'firm' THEN 3 WHEN 'plan' THEN 4 ELSE 5
        END AS scope_rank
      FROM public.entitlement_overrides o
      WHERE o.approval_status = 'approved'
        AND (o.starts_at IS NULL OR o.starts_at <= now())
        AND (o.expires_at IS NULL OR o.expires_at > now())
        AND (
          o.scope = 'global'
          OR (o.scope = 'plan' AND o.plan_code = _plan)
          OR (o.scope = 'business' AND o.scope_id = _company_id)
          OR (o.scope = 'user' AND _user_id IS NOT NULL AND o.scope_id = _user_id)
          OR (o.scope = 'firm' AND o.scope_id IN (
            SELECT l.firm_id FROM public.firm_client_links l
            WHERE l.company_id = _company_id AND l.revoked_at IS NULL
          ))
        )
      UNION ALL
      SELECT l.feature_key,
        CASE WHEN l.enabled THEN 'allow' ELSE 'deny' END,
        'plan', 'plan', 'Included on the subscribed plan version.', l.limit_value,
        8, 4
      FROM public.plan_version_limits l
      WHERE l.version_id = _version
      UNION ALL
      SELECT f.key, 'deny', 'suspension', 'business',
        'The business is suspended. Records stay available to read.', NULL::bigint,
        2, 2
      FROM public.billing_features f
      WHERE EXISTS (
        SELECT 1 FROM public.platform_tenant_controls t
        WHERE t.company_id = _company_id AND t.status = 'suspended'
      )
      UNION ALL
      SELECT f.feature_key, 'deny', 'industry', 'business',
        'Not available for this business''s industry.', NULL::bigint,
        3, 2
      FROM public.industry_features f
      JOIN public.companies c ON c.industry_code = f.industry_code
      WHERE c.id = _company_id AND NOT f.eligible
      UNION ALL
      SELECT r.feature_key, 'deny', 'kill_switch', 'global', 'Global kill switch.', NULL::bigint, 1, 5
      FROM public.feature_rollouts r
      WHERE r.mode = 'killed' AND (r.ends_at IS NULL OR r.ends_at > now())
      UNION ALL
      SELECT f.key,
        CASE WHEN f.default_enabled THEN 'allow' ELSE 'deny' END,
        'default', 'global', 'Catalogue default.', NULL::bigint,
        9, 5
      FROM public.billing_features f
    ) candidates
    ORDER BY feature_key, source_rank, scope_rank, CASE effect WHEN 'deny' THEN 0 ELSE 1 END
  ) winners;

  SELECT c.country_code INTO _region FROM public.companies c WHERE c.id = _company_id;
  SELECT s.status = 'trialing' AND s.trial_ends_at > now() INTO _trialing
  FROM public.company_subscriptions s WHERE s.company_id = _company_id;
  _trialing := coalesce(_trialing, false);

  FOR _patch IN SELECT key AS feature_key, value AS decision FROM jsonb_each(_result)
  LOOP
    IF (_patch.decision ->> 'allowed') IS DISTINCT FROM 'true' THEN CONTINUE; END IF;
    IF (_patch.decision ->> 'source') NOT IN ('plan', 'default') THEN CONTINUE; END IF;
    SELECT * INTO _roll FROM public.feature_rollouts r
    WHERE r.feature_key = _patch.feature_key
    ORDER BY r.created_at DESC
    LIMIT 1;
    IF NOT FOUND THEN CONTINUE; END IF;
    _decision := public.rollout_decision(
      _roll.mode, _roll.percent, _company_id::text, _company_id, _patch.feature_key, _roll.allowlist,
      _region, _roll.target_region, _trialing, _roll.starts_at, _roll.ends_at, now()
    );
    IF (_decision ->> 'included') = 'true' THEN CONTINUE; END IF;
    _result := jsonb_set(_result, ARRAY[_patch.feature_key], jsonb_build_object(
      'allowed', false,
      'source', _patch.decision ->> 'source',
      'scope', _patch.decision ->> 'scope',
      'reason', _decision ->> 'reason',
      'limit', _patch.decision -> 'limit'
    ));
  END LOOP;
  RETURN _result;
END;
$function$;
