-- Platform feature administration: plan-feature editing and feature rollouts.
--
-- Replaces the unapplied 20261129180000_platform_feature_admin.sql from PR #126, which wrote a
-- non-existent platform_billing_audit.plan_code column, duplicated platform_draft_plan_limits and
-- skipped the owner/finance, rate-limit, lock and audit conventions.
--
-- Design (see docs/decisions/001 and 005):
-- * One plan catalogue. Plan-feature changes go through platform_draft_plan_limits (fork a new
--   version from the published one) or platform_update_plan_version_limits (edit a draft/review
--   version in place). Both share private.apply_plan_limit_changes, so validation exists once.
-- * Published and archived versions are never modified.
-- * Only a version's creator may edit it in place, so the existing "another owner must publish
--   what you drafted" rule cannot be bypassed by editing someone else's draft.
-- * Feature rollouts stay append-only: the newest row per feature is effective, as read by
--   public.winning_entitlements. "Updating" a rollout inserts a superseding row, guarded by an
--   optimistic expected-current id.
-- * The 'killed' mode is never written here. Kill switches stay on the approval workflow
--   (platform_set_entitlement with source kill_switch -> approval_requests).
-- * Every write: SECURITY DEFINER, search_path '', explicit permission, rate limit, advisory lock,
--   private.platform_log audit with before/after state and a required reason.
--
-- Idempotent: safe to apply more than once.
-- Reverse: DROP FUNCTION public.platform_update_plan_version_limits(uuid, jsonb, text),
--   public.platform_plan_feature_matrix(text), public.platform_set_feature_rollout(text, text,
--   integer, uuid[], text, timestamptz, timestamptz, uuid, text),
--   public.platform_list_feature_rollouts(text), private.apply_plan_limit_changes(uuid, jsonb),
--   private.plan_dependency_issues(uuid, text[]); then reapply platform_draft_plan_limits from
--   20261105173804_billing_pricing_engine.sql. No table or data changes to reverse.

-- Never-applied PR #126 functions (no-ops where they do not exist).
DROP FUNCTION IF EXISTS public.platform_set_plan_feature(uuid, text, boolean, bigint, text);
DROP FUNCTION IF EXISTS public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, text);

-- ---------------------------------------------------------------------------
-- 1. Shared plan-limit validation and write path
-- ---------------------------------------------------------------------------

-- Dependency issues for a plan version, limited to dependencies that touch _keys, so an
-- existing issue elsewhere in the plan does not block an unrelated change. A feature without a
-- limits row falls back to its catalogue default, matching public.winning_entitlements.
CREATE OR REPLACE FUNCTION private.plan_dependency_issues(_version_id uuid, _keys text[])
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH effective AS (
    SELECT f.key, coalesce(l.enabled, f.default_enabled) AS enabled
      FROM public.billing_features f
      LEFT JOIN public.plan_version_limits l ON l.version_id = _version_id AND l.feature_key = f.key
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'featureKey', d.feature_key, 'otherKey', d.other_key, 'kind', d.kind,
           'message', CASE d.kind
             WHEN 'requires' THEN d.feature_key || ' requires ' || d.other_key
             ELSE d.feature_key || ' conflicts with ' || d.other_key END)
         ORDER BY d.feature_key, d.other_key), '[]'::jsonb)
    FROM public.feature_dependencies d
    JOIN effective a ON a.key = d.feature_key
    JOIN effective b ON b.key = d.other_key
   WHERE (d.feature_key = ANY (_keys) OR d.other_key = ANY (_keys))
     AND ((d.kind = 'requires' AND a.enabled AND NOT b.enabled)
       OR (d.kind = 'conflicts' AND a.enabled AND b.enabled));
$$;

-- Validates and applies a batch of {featureKey, enabled, limit} changes to a version that the
-- caller has already locked and proven editable. Returns the before and after rows of the
-- changed features. Raises 22023 on invalid input or dependency violations.
CREATE OR REPLACE FUNCTION private.apply_plan_limit_changes(_version_id uuid, _changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  change jsonb;
  feature text;
  metering text;
  keys text[] := '{}';
  before_rows jsonb;
  after_rows jsonb;
  issues jsonb;
BEGIN
  IF _changes IS NULL OR jsonb_typeof(_changes) <> 'array' OR jsonb_array_length(_changes) = 0
     OR jsonb_array_length(_changes) > 100 THEN
    RAISE EXCEPTION 'Provide between 1 and 100 feature changes' USING ERRCODE = '22023';
  END IF;

  FOR change IN SELECT value FROM jsonb_array_elements(_changes) LOOP
    IF jsonb_typeof(change) <> 'object' THEN
      RAISE EXCEPTION 'Each change must be an object' USING ERRCODE = '22023';
    END IF;
    feature := change ->> 'featureKey';
    SELECT f.metering INTO metering FROM public.billing_features f WHERE f.key = feature;
    IF feature IS NULL OR NOT FOUND THEN
      RAISE EXCEPTION 'Unknown feature %', coalesce(feature, '(missing)') USING ERRCODE = '22023';
    END IF;
    IF feature = ANY (keys) THEN
      RAISE EXCEPTION 'Feature % appears more than once', feature USING ERRCODE = '22023';
    END IF;
    keys := keys || feature;
    IF jsonb_typeof(change -> 'enabled') IS DISTINCT FROM 'boolean'
       OR (change ? 'limit' AND jsonb_typeof(change -> 'limit') NOT IN ('number', 'null'))
    THEN
      RAISE EXCEPTION 'Feature % needs enabled true/false and a non-negative limit or null', feature USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(change -> 'limit') = 'number' THEN
      IF (change ->> 'limit')::numeric < 0
         OR (change ->> 'limit')::numeric <> trunc((change ->> 'limit')::numeric)
         OR (change ->> 'limit')::numeric > 9007199254740991 THEN
        RAISE EXCEPTION 'Feature % needs enabled true/false and a non-negative limit or null', feature USING ERRCODE = '22023';
      END IF;
      IF metering = 'none' THEN
        RAISE EXCEPTION 'Feature % is on/off only and cannot take a numeric limit', feature USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;

  -- Every changed key appears; null means no row (the catalogue default applied).
  SELECT coalesce(jsonb_object_agg(k.key, CASE WHEN l.feature_key IS NULL THEN 'null'::jsonb
           ELSE jsonb_build_object('enabled', l.enabled, 'limit', l.limit_value) END), '{}'::jsonb)
    INTO before_rows
    FROM unnest(keys) AS k(key)
    LEFT JOIN public.plan_version_limits l ON l.version_id = _version_id AND l.feature_key = k.key;

  FOR change IN SELECT value FROM jsonb_array_elements(_changes) LOOP
    INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
    VALUES (_version_id, change ->> 'featureKey', (change ->> 'enabled')::boolean,
            CASE WHEN jsonb_typeof(change -> 'limit') = 'number' THEN (change ->> 'limit')::bigint END)
    ON CONFLICT (version_id, feature_key) DO UPDATE
      SET enabled = EXCLUDED.enabled, limit_value = EXCLUDED.limit_value;
  END LOOP;

  issues := private.plan_dependency_issues(_version_id, keys);
  IF jsonb_array_length(issues) > 0 THEN
    RAISE EXCEPTION 'Feature dependencies are not met: %',
      (SELECT string_agg(i ->> 'message', '; ') FROM jsonb_array_elements(issues) i)
      USING ERRCODE = '22023', DETAIL = issues::text;
  END IF;

  SELECT coalesce(jsonb_object_agg(l.feature_key,
           jsonb_build_object('enabled', l.enabled, 'limit', l.limit_value)), '{}'::jsonb)
    INTO after_rows
    FROM public.plan_version_limits l
   WHERE l.version_id = _version_id AND l.feature_key = ANY (keys);

  RETURN jsonb_build_object('before', before_rows, 'after', after_rows, 'keys', to_jsonb(keys));
END $$;

-- ---------------------------------------------------------------------------
-- 2. Fork a new draft from the published version (existing RPC, same contract)
-- ---------------------------------------------------------------------------
-- Unchanged signature and result. Now also: owner/finance only, rate limited, serialised with
-- price actions, dependency validated, and the audit row carries before/after state.
CREATE OR REPLACE FUNCTION public.platform_draft_plan_limits(_plan_code text, _changes jsonb, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  published public.plan_versions%ROWTYPE;
  vid uuid;
  staff_role text := public.platform_role();
  status_text text;
  applied jsonb;
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF staff_role IS NULL OR staff_role NOT IN ('platform_owner', 'platform_finance') THEN
    RAISE EXCEPTION 'Billing staff and an active MFA session are required' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Record a reason' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  PERFORM pg_advisory_xact_lock(47329212);
  SELECT * INTO published FROM public.plan_versions
   WHERE plan_code = _plan_code AND status = 'published' ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The plan has no published version to start from' USING ERRCODE = '22023';
  END IF;
  status_text := CASE WHEN staff_role = 'platform_finance'
    AND coalesce((SELECT require_owner_approval FROM public.billing_settings WHERE id), true)
    THEN 'review' ELSE 'draft' END;
  INSERT INTO public.plan_versions (plan_code, version_no, status, name, audience, summary, badge, sort_order,
                                    visibility, created_by, reason, price_book)
  SELECT _plan_code, max(v.version_no) + 1, status_text, published.name, published.audience, published.summary,
         published.badge, published.sort_order, 'draft', auth.uid(), btrim(_reason), published.price_book
    FROM public.plan_versions v WHERE v.plan_code = _plan_code
  RETURNING id INTO vid;
  INSERT INTO public.plan_prices (version_id, currency, billing_interval, amount_minor, needs_review, country_code,
    strategy, base_currency, base_amount_minor, fx_rate_id, fx_rate, markup_bps, rounding_mode)
  SELECT vid, currency, billing_interval, amount_minor, needs_review, country_code,
    strategy, base_currency, base_amount_minor, fx_rate_id, fx_rate, markup_bps, rounding_mode
    FROM public.plan_prices WHERE version_id = published.id AND archived_at IS NULL;
  INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
  SELECT vid, feature_key, enabled, limit_value FROM public.plan_version_limits WHERE version_id = published.id;

  applied := private.apply_plan_limit_changes(vid, _changes);

  PERFORM private.platform_log('plan.limits_drafted', 'plan_version', vid::text,
    jsonb_build_object('fromVersionId', published.id, 'features', applied -> 'before'),
    jsonb_build_object('changes', _changes, 'status', status_text, 'features', applied -> 'after'),
    btrim(_reason));
  RETURN jsonb_build_object('versionId', vid, 'status', status_text, 'fromVersionId', published.id);
END $$;

-- ---------------------------------------------------------------------------
-- 3. Edit an existing draft or review version in place
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_update_plan_version_limits(_version_id uuid, _changes jsonb, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target public.plan_versions%ROWTYPE;
  staff_role text := public.platform_role();
  applied jsonb;
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF staff_role IS NULL OR staff_role NOT IN ('platform_owner', 'platform_finance') THEN
    RAISE EXCEPTION 'Billing staff and an active MFA session are required' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Record a reason' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  -- Same lock as price draft/publish/rollback: an edit can never interleave with a publish.
  PERFORM pg_advisory_xact_lock(47329212);
  SELECT * INTO target FROM public.plan_versions WHERE id = _version_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan version not found' USING ERRCODE = 'P0002';
  END IF;
  IF target.status NOT IN ('draft', 'review') THEN
    RAISE EXCEPTION 'Only draft or review versions can be edited. Published and archived versions are immutable.'
      USING ERRCODE = '55000';
  END IF;
  IF target.created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the person who drafted this version can edit it. Start a new draft instead.'
      USING ERRCODE = '42501';
  END IF;

  applied := private.apply_plan_limit_changes(target.id, _changes);

  PERFORM private.platform_log('plan.limits_updated', 'plan_version', target.id::text,
    jsonb_build_object('status', target.status, 'features', applied -> 'before'),
    jsonb_build_object('status', target.status, 'features', applied -> 'after'),
    btrim(_reason));
  RETURN jsonb_build_object('versionId', target.id, 'status', target.status,
    'changed', jsonb_array_length(applied -> 'keys'));
END $$;

-- ---------------------------------------------------------------------------
-- 4. Plan-feature matrix (read)
-- ---------------------------------------------------------------------------
-- Plans, versions, limits, the feature catalogue, dependencies and recent plan-feature audit
-- history in one call. editable is computed here so the browser never decides it.
CREATE OR REPLACE FUNCTION public.platform_plan_feature_matrix(_plan_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  can_edit boolean;
BEGIN
  PERFORM private.require_platform('billing.view');
  can_edit := coalesce(private.platform_can('billing.manage')
    AND public.platform_role() IN ('platform_owner', 'platform_finance'), false);
  RETURN jsonb_build_object(
    'canEdit', can_edit,
    'plans', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'code', p.code, 'name', p.name, 'rank', p.plan_rank, 'isPublic', p.is_public, 'isActive', p.is_active,
        'versions', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', v.id, 'versionNo', v.version_no, 'status', v.status, 'visibility', v.visibility,
            'reason', v.reason, 'createdBy', v.created_by, 'createdAt', v.created_at,
            'publishedAt', v.published_at, 'priceBook', v.price_book,
            'editable', can_edit AND v.status IN ('draft', 'review') AND v.created_by IS NOT DISTINCT FROM auth.uid(),
            'limits', coalesce((
              SELECT jsonb_object_agg(l.feature_key, jsonb_build_object('enabled', l.enabled, 'limit', l.limit_value))
                FROM public.plan_version_limits l WHERE l.version_id = v.id), '{}'::jsonb))
            ORDER BY v.version_no DESC)
          FROM public.plan_versions v WHERE v.plan_code = p.code), '[]'::jsonb))
        ORDER BY p.plan_rank, p.code)
      FROM public.billing_plans p
     WHERE _plan_code IS NULL OR p.code = _plan_code), '[]'::jsonb),
    'features', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', f.key, 'label', f.label, 'description', f.description, 'category', f.category,
        'module', f.module, 'metering', f.metering, 'availability', f.availability,
        'defaultEnabled', f.default_enabled) ORDER BY f.module, f.key)
      FROM public.billing_features f), '[]'::jsonb),
    'dependencies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('featureKey', d.feature_key, 'otherKey', d.other_key, 'kind', d.kind)
        ORDER BY d.feature_key, d.other_key)
      FROM public.feature_dependencies d), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_agg(recent.h ORDER BY recent.at DESC, recent.id DESC)
        FROM (
          SELECT a.created_at AS at, a.id,
                 jsonb_build_object('id', a.id, 'action', a.action, 'versionId', a.entity_id,
                   'actor', a.actor_user_id, 'reason', a.reason, 'at', a.created_at,
                   'before', a.before_state, 'after', a.after_state) AS h
            FROM public.platform_audit a
           WHERE a.entity_type = 'plan_version'
             AND a.action IN ('plan.limits_drafted', 'plan.limits_updated', 'price.draft', 'price.publish', 'price.rollback')
             AND (_plan_code IS NULL OR a.entity_id IN (
               SELECT v.id::text FROM public.plan_versions v WHERE v.plan_code = _plan_code))
           ORDER BY a.created_at DESC
           LIMIT 50) recent), '[]'::jsonb)
  );
END $$;

-- ---------------------------------------------------------------------------
-- 5. Feature rollouts (write)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_set_feature_rollout(
  _feature_key text,
  _mode text,
  _percent integer,
  _allowlist uuid[],
  _target_region text,
  _starts_at timestamptz,
  _ends_at timestamptz,
  _expected_current uuid,
  _reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_row public.feature_rollouts%ROWTYPE;
  new_id uuid;
  region text := nullif(upper(btrim(coalesce(_target_region, ''))), '');
  members uuid[] := coalesce(_allowlist, '{}');
  pct integer;
  after_row jsonb;
BEGIN
  PERFORM private.require_platform('features.manage');
  IF length(btrim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Record a reason (at least 3 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  IF _feature_key IS NULL OR NOT EXISTS (SELECT 1 FROM public.billing_features f WHERE f.key = _feature_key) THEN
    RAISE EXCEPTION 'Unknown feature' USING ERRCODE = '22023';
  END IF;
  IF _mode = 'killed' THEN
    RAISE EXCEPTION 'Global kill switches are requested through platform approvals, not rollouts.'
      USING ERRCODE = '42501';
  END IF;
  IF _mode IS NULL OR _mode NOT IN ('immediate', 'scheduled', 'percentage', 'allowlist', 'internal', 'trial', 'region') THEN
    RAISE EXCEPTION 'Unsupported rollout mode' USING ERRCODE = '22023';
  END IF;
  IF _mode = 'percentage' THEN
    IF _percent IS NULL OR _percent NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Percentage must be between 0 and 100' USING ERRCODE = '22023';
    END IF;
    pct := _percent;
  ELSE
    pct := 100;
  END IF;
  IF _mode = 'scheduled' AND _starts_at IS NULL THEN
    RAISE EXCEPTION 'A scheduled rollout needs a start time' USING ERRCODE = '22023';
  END IF;
  IF _starts_at IS NOT NULL AND _ends_at IS NOT NULL AND _ends_at <= _starts_at THEN
    RAISE EXCEPTION 'Rollout end must be after its start' USING ERRCODE = '22023';
  END IF;
  IF _ends_at IS NOT NULL AND _ends_at <= now() THEN
    RAISE EXCEPTION 'Rollout end must be in the future' USING ERRCODE = '22023';
  END IF;
  IF _mode = 'region' THEN
    IF region IS NULL OR region !~ '^[A-Z]{2}$' THEN
      RAISE EXCEPTION 'A two-letter target region is required' USING ERRCODE = '22023';
    END IF;
  ELSE
    region := NULL;
  END IF;
  IF _mode IN ('allowlist', 'internal') THEN
    SELECT coalesce(array_agg(DISTINCT m), '{}') INTO members FROM unnest(members) m WHERE m IS NOT NULL;
    IF cardinality(members) = 0 THEN
      RAISE EXCEPTION 'Add at least one organisation to the allowlist' USING ERRCODE = '22023';
    END IF;
    IF cardinality(members) > 500 THEN
      RAISE EXCEPTION 'An allowlist can hold at most 500 organisations' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(members) m WHERE NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = m)) THEN
      RAISE EXCEPTION 'Every allowlist entry must be an existing organisation' USING ERRCODE = '22023';
    END IF;
  ELSE
    members := '{}';
  END IF;

  -- Serialise changes per feature and reject stale edits.
  PERFORM pg_advisory_xact_lock(hashtextextended('platform.feature_rollout:' || _feature_key, 0));
  -- "Current" matches platform_list_feature_rollouts: the newest non-kill-switch row. Kill
  -- switches are approval-managed and are not superseded here.
  SELECT * INTO current_row FROM public.feature_rollouts r
   WHERE r.feature_key = _feature_key AND r.mode <> 'killed'
   ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
  IF current_row.id IS DISTINCT FROM _expected_current THEN
    RAISE EXCEPTION 'This rollout changed since you opened it. Reload and try again.' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.feature_rollouts
    (feature_key, mode, percent, allowlist, target_region, starts_at, ends_at, reason, created_by)
  VALUES
    (_feature_key, _mode, pct, members, region, _starts_at, _ends_at, btrim(_reason), auth.uid())
  RETURNING id, to_jsonb(feature_rollouts.*) INTO new_id, after_row;

  PERFORM private.platform_log('feature.rollout.set', 'feature_rollout', new_id::text,
    CASE WHEN current_row.id IS NULL THEN NULL ELSE to_jsonb(current_row) END,
    after_row, btrim(_reason));
  RETURN jsonb_build_object('ok', true, 'id', new_id, 'supersedes', current_row.id);
END $$;

-- ---------------------------------------------------------------------------
-- 6. Feature rollouts (read)
-- ---------------------------------------------------------------------------
-- Current rollout per feature plus kill-switch state. With a feature key, also that feature's
-- full rollout history (newest first, at most 100 rows) and its rollout audit entries.
CREATE OR REPLACE FUNCTION public.platform_list_feature_rollouts(_feature_key text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('features.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('features.manage'),
    'features', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', f.key, 'label', f.label, 'module', f.module, 'availability', f.availability,
        'current', (
          SELECT to_jsonb(r) FROM public.feature_rollouts r
           WHERE r.feature_key = f.key AND r.mode <> 'killed'
           ORDER BY r.created_at DESC, r.id DESC LIMIT 1),
        'killSwitch', EXISTS (
          SELECT 1 FROM public.feature_rollouts r
           WHERE r.feature_key = f.key AND r.mode = 'killed' AND (r.ends_at IS NULL OR r.ends_at > now()))
          OR EXISTS (
          SELECT 1 FROM public.entitlement_overrides o
           WHERE o.feature_key = f.key AND o.source = 'kill_switch' AND o.approval_status = 'approved'
             AND (o.starts_at IS NULL OR o.starts_at <= now()) AND (o.expires_at IS NULL OR o.expires_at > now())))
        ORDER BY f.module, f.key)
      FROM public.billing_features f
     WHERE _feature_key IS NULL OR f.key = _feature_key), '[]'::jsonb),
    'history', CASE WHEN _feature_key IS NULL THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id DESC)
        FROM (SELECT * FROM public.feature_rollouts r
               WHERE r.feature_key = _feature_key
               ORDER BY r.created_at DESC, r.id DESC LIMIT 100) r), '[]'::jsonb) END,
    'audit', CASE WHEN _feature_key IS NULL THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'actor', a.actor_user_id,
               'reason', a.reason, 'at', a.created_at, 'before', a.before_state, 'after', a.after_state)
               ORDER BY a.created_at DESC)
        FROM (SELECT * FROM public.platform_audit a
               WHERE a.entity_type = 'feature_rollout' AND a.action = 'feature.rollout.set'
                 AND a.after_state ->> 'feature_key' = _feature_key
               ORDER BY a.created_at DESC LIMIT 50) a), '[]'::jsonb) END
  );
END $$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION private.plan_dependency_issues(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.apply_plan_limit_changes(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_draft_plan_limits(text, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_update_plan_version_limits(uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_plan_feature_matrix(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_list_feature_rollouts(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_draft_plan_limits(text, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_update_plan_version_limits(uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_plan_feature_matrix(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_list_feature_rollouts(text) TO authenticated;
