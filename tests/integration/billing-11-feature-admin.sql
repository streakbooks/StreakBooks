-- Platform feature administration (20261130100000_billing_platform_feature_admin.sql):
-- plan-feature drafting and in-place editing, dependency validation, published immutability,
-- feature rollouts, kill-switch separation, permissions, audit and grants.
-- Runs last in the billing suite on the same database; uses its own users, features and plan rows.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

CREATE FUNCTION pg_temp.ok(_cond boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce(_cond, false) THEN RAISE EXCEPTION 'FAIL %', _label; END IF;
  RAISE NOTICE 'PASS %', _label;
END $$;
CREATE FUNCTION pg_temp.expect_error(_sql text, _state text, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state THEN
      RAISE EXCEPTION 'FAIL %: expected SQLSTATE % but got % (%)', _label, _state, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _label;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected SQLSTATE % but the statement succeeded', _label, _state;
END $$;
CREATE FUNCTION pg_temp.act(_uid text, _aal text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN _uid IS NULL THEN '' ELSE json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal)::text END,
    false);
$$;
SELECT pg_temp.act(NULL, NULL);

-- The shared fixture grants owner and finance every permission. Use the production permission
-- map (20261102120000_entitlement_price_book.sql) so owner-only and finance rules are exercised.
-- Custom platform roles are not part of this fixture.
CREATE OR REPLACE FUNCTION private.platform_can(_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(auth.jwt()->>'aal' = 'aal2' AND private.platform_session_ok() AND (
   public.platform_role() = 'platform_owner'
   OR (public.platform_role() = 'platform_finance' AND _permission IN ('overview.view', 'subscriptions.view', 'billing.view', 'billing.manage', 'approvals.view'))
   OR (public.platform_role() = 'platform_support' AND _permission IN ('overview.view', 'businesses.view', 'users.view', 'firms.view', 'support.view', 'support.manage', 'notifications.view'))
 ), false);
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000fa001', 'fa-owner-one@example.test'),
  ('00000000-0000-0000-0000-0000000fa002', 'fa-owner-two@example.test'),
  ('00000000-0000-0000-0000-0000000fa003', 'fa-finance@example.test'),
  ('00000000-0000-0000-0000-0000000fa004', 'fa-support@example.test'),
  ('00000000-0000-0000-0000-0000000fa005', 'fa-customer@example.test');
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000fa001', 'platform_owner'),
  ('00000000-0000-0000-0000-0000000fa002', 'platform_owner'),
  ('00000000-0000-0000-0000-0000000fa003', 'platform_finance'),
  ('00000000-0000-0000-0000-0000000fa004', 'platform_support');
INSERT INTO public.companies (id, name, created_by, country_code) VALUES
  ('00000000-0000-0000-0000-0000000fac01', 'Feature admin pilot', '00000000-0000-0000-0000-0000000fa005', 'IN');

-- Self-contained catalogue rows and a dependency graph for this suite.
INSERT INTO public.billing_features (key, label, description, category, module, metering, cost_tag, catalogue_status, default_enabled, version_no)
VALUES ('fa_base', 'FA base', 'Base module.', 'module', 'accounting', 'none', NULL, 'live', false, 1),
       ('fa_addon', 'FA add-on', 'Needs the base module.', 'module', 'accounting', 'none', NULL, 'live', false, 1),
       ('fa_rival', 'FA rival', 'Conflicts with the add-on.', 'module', 'accounting', 'none', NULL, 'live', false, 1),
       ('fa_seats', 'FA seats', 'Metered seats.', 'limit', 'accounting', 'count', NULL, 'live', true, 1);
INSERT INTO public.feature_dependencies (feature_key, other_key, kind) VALUES
  ('fa_addon', 'fa_base', 'requires'),
  ('fa_addon', 'fa_rival', 'conflicts');

CREATE TEMP TABLE fa_published AS
  SELECT l.* FROM public.plan_version_limits l JOIN public.plan_versions v ON v.id = l.version_id
   WHERE v.plan_code = 'pro' AND v.status = 'published';
CREATE TEMP TABLE fa_frozen AS
  SELECT l.* FROM public.plan_version_limits l JOIN public.plan_versions v ON v.id = l.version_id
   WHERE v.status IN ('published', 'archived');
GRANT SELECT ON fa_published, fa_frozen TO authenticated;

-- ---------------------------------------------------------------- permissions: plan features
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa005', 'aal2');
SELECT pg_temp.expect_error($$SELECT public.platform_plan_feature_matrix(NULL)$$, '42501', 'A customer cannot read the plan-feature matrix');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","enabled":true,"limit":3}]', 'customer try')$$,
  '42501', 'A customer cannot draft plan features');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa004', 'aal2');
SELECT pg_temp.expect_error($$SELECT public.platform_plan_feature_matrix(NULL)$$, '42501', 'Platform support cannot read plan billing');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal1');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","enabled":true,"limit":3}]', 'no mfa')$$,
  '42501', 'An owner without MFA (aal1) cannot draft');

-- ---------------------------------------------------------------- drafting
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa003', 'aal2');
SELECT pg_temp.ok((public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","enabled":true,"limit":7}]',
  'Finance proposes seats') ->> 'status') = 'review', 'A finance draft goes to owner review');
CREATE TEMP TABLE fa_finance_version AS
  SELECT id FROM public.plan_versions WHERE plan_code = 'pro' AND created_by = '00000000-0000-0000-0000-0000000fa003'
   ORDER BY version_no DESC LIMIT 1;
GRANT SELECT ON fa_finance_version TO authenticated;

SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
CREATE TEMP TABLE fa_counts AS SELECT count(*) AS n FROM public.plan_versions WHERE plan_code = 'pro';
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_addon","enabled":true}]', 'Add-on alone')$$,
  '22023', 'Enabling a feature without its required feature is refused');
SELECT pg_temp.ok((SELECT count(*) FROM public.plan_versions WHERE plan_code = 'pro') = (SELECT n FROM fa_counts),
  'A refused draft leaves no partial version behind');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro',
  '[{"featureKey":"fa_base","enabled":true},{"featureKey":"fa_addon","enabled":true},{"featureKey":"fa_rival","enabled":true}]', 'Rivals')$$,
  '22023', 'Enabling conflicting features is refused');
SELECT pg_temp.ok((public.platform_draft_plan_limits('pro',
  '[{"featureKey":"fa_base","enabled":true},{"featureKey":"fa_addon","enabled":true}]', 'Owner drafts add-on') ->> 'status') = 'draft',
  'An owner draft with satisfied dependencies is a draft');
CREATE TEMP TABLE fa_owner_version AS
  SELECT id FROM public.plan_versions WHERE plan_code = 'pro' AND created_by = '00000000-0000-0000-0000-0000000fa001'
   ORDER BY version_no DESC LIMIT 1;
GRANT SELECT ON fa_owner_version TO authenticated;
SELECT pg_temp.ok((SELECT enabled FROM public.plan_version_limits WHERE version_id = (SELECT id FROM fa_owner_version) AND feature_key = 'fa_addon'),
  'The draft carries the requested feature');
SELECT pg_temp.ok((SELECT count(*) FROM public.plan_version_limits WHERE version_id = (SELECT id FROM fa_owner_version))
  >= (SELECT count(*) FROM fa_published), 'The draft copies every published limit forward');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.platform_audit a WHERE a.action = 'plan.limits_drafted'
  AND a.entity_id = (SELECT id::text FROM fa_owner_version)
  AND a.after_state -> 'features' -> 'fa_addon' ->> 'enabled' = 'true'
  AND a.before_state ? 'fromVersionId' AND a.reason = 'Owner drafts add-on'), 'Drafting is audited with before/after state and the reason');

-- ---------------------------------------------------------------- input validation (shared helper)
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_base","enabled":true,"limit":5}]', 'limit on toggle')$$,
  '22023', 'An on/off feature cannot take a numeric limit');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","enabled":true,"limit":2.5}]', 'fraction')$$,
  '22023', 'A fractional limit is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","limit":2}]', 'no enabled')$$,
  '22023', 'A change without enabled is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro',
  '[{"featureKey":"fa_seats","enabled":true},{"featureKey":"fa_seats","enabled":false}]', 'duplicate')$$,
  '22023', 'A feature listed twice is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[]', 'empty')$$, '22023', 'An empty change list is refused');
SELECT pg_temp.expect_error(format($$SELECT public.platform_draft_plan_limits('pro', %L, 'too many')$$,
  (SELECT jsonb_agg(jsonb_build_object('featureKey', 'fa_seats', 'enabled', true)) FROM generate_series(1, 101))),
  '22023', 'More than 100 changes are refused');
SELECT pg_temp.expect_error($$SELECT public.platform_draft_plan_limits('pro', '[{"featureKey":"fa_seats","enabled":true}]', '  ')$$,
  '22023', 'A blank reason is refused');

-- ---------------------------------------------------------------- in-place editing
SELECT pg_temp.ok((public.platform_update_plan_version_limits((SELECT id FROM fa_owner_version),
  '[{"featureKey":"fa_seats","enabled":true,"limit":12}]', 'Raise draft seats') ->> 'changed')::int = 1,
  'The creator edits their own draft in place');
SELECT pg_temp.ok((SELECT limit_value FROM public.plan_version_limits WHERE version_id = (SELECT id FROM fa_owner_version)
  AND feature_key = 'fa_seats') = 12, 'The in-place edit is stored');
SELECT pg_temp.ok((SELECT a.before_state -> 'features' ? 'fa_seats'
  AND a.after_state -> 'features' -> 'fa_seats' ->> 'limit' = '12'
  FROM public.platform_audit a WHERE a.action = 'plan.limits_updated' AND a.entity_id = (SELECT id::text FROM fa_owner_version)
  ORDER BY a.id DESC LIMIT 1), 'In-place edits are audited with before/after state');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_base","enabled":false}]', 'Drop base')$$,
  (SELECT id FROM fa_owner_version)), '22023', 'Disabling a feature another enabled feature requires is refused');
SELECT pg_temp.ok((SELECT enabled FROM public.plan_version_limits WHERE version_id = (SELECT id FROM fa_owner_version) AND feature_key = 'fa_base'),
  'The refused edit changed nothing');

SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa002', 'aal2');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_seats","enabled":true,"limit":1}]', 'Other owner')$$,
  (SELECT id FROM fa_owner_version)), '42501', 'Another owner cannot edit a draft they did not create (four-eyes preserved)');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_seats","enabled":true,"limit":1}]', 'Edit review')$$,
  (SELECT id FROM fa_finance_version)), '42501', 'An owner cannot edit a finance review version in place');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_seats","enabled":true,"limit":1}]', 'Edit published')$$,
  (SELECT v.id FROM public.plan_versions v WHERE v.plan_code = 'pro' AND v.status = 'published' LIMIT 1)),
  '55000', 'A published version is immutable');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_seats","enabled":true,"limit":1}]', 'Edit archived')$$,
  (SELECT v.id FROM public.plan_versions v WHERE v.status = 'archived' LIMIT 1)),
  '55000', 'An archived version is immutable');
SELECT pg_temp.expect_error($$SELECT public.platform_update_plan_version_limits('00000000-0000-0000-0000-00000000dead', '[{"featureKey":"fa_seats","enabled":true}]', 'Missing')$$,
  'P0002', 'An unknown version is reported as not found');

SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa003', 'aal2');
SELECT pg_temp.ok((public.platform_update_plan_version_limits((SELECT id FROM fa_finance_version),
  '[{"featureKey":"fa_seats","enabled":true,"limit":8}]', 'Finance tweak') ->> 'status') = 'review',
  'Finance edits their own review version and it stays in review');

-- Existing issues elsewhere in a version do not block unrelated changes.
SELECT pg_temp.act(NULL, NULL);
INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
  SELECT id, 'fa_addon', true, NULL FROM fa_finance_version
  ON CONFLICT (version_id, feature_key) DO UPDATE SET enabled = true;
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa003', 'aal2');
SELECT pg_temp.ok((public.platform_update_plan_version_limits((SELECT id FROM fa_finance_version),
  '[{"featureKey":"fa_seats","enabled":true,"limit":9}]', 'Unrelated edit') ->> 'changed')::int = 1,
  'A pre-existing dependency issue does not block an unrelated change');
SELECT pg_temp.expect_error(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"fa_addon","enabled":true}]', 'Touch addon')$$,
  (SELECT id FROM fa_finance_version)), '22023', 'Touching the feature with the issue reports it');

SELECT pg_temp.act(NULL, NULL);
SELECT pg_temp.ok(NOT EXISTS (
  (SELECT version_id, feature_key, enabled, limit_value FROM fa_frozen
   EXCEPT SELECT version_id, feature_key, enabled, limit_value FROM public.plan_version_limits)
  UNION ALL
  (SELECT l.version_id, l.feature_key, l.enabled, l.limit_value FROM public.plan_version_limits l
     JOIN public.plan_versions v ON v.id = l.version_id AND v.status IN ('published', 'archived')
   EXCEPT SELECT version_id, feature_key, enabled, limit_value FROM fa_frozen)),
  'No published or archived plan limit changed during the suite');

-- ---------------------------------------------------------------- matrix read
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
CREATE TEMP TABLE fa_matrix AS SELECT public.platform_plan_feature_matrix('pro') AS m;
GRANT SELECT ON fa_matrix TO authenticated;
SELECT pg_temp.ok((SELECT (m ->> 'canEdit')::boolean FROM fa_matrix), 'An owner can edit');
SELECT pg_temp.ok((SELECT jsonb_array_length(m -> 'plans') = 1 AND m -> 'plans' -> 0 ->> 'code' = 'pro' FROM fa_matrix),
  'The matrix filters to the requested plan');
SELECT pg_temp.ok((SELECT bool_and(CASE
    WHEN v ->> 'id' = (SELECT id::text FROM fa_owner_version) THEN (v ->> 'editable')::boolean
    ELSE NOT (v ->> 'editable')::boolean END)
  FROM fa_matrix, jsonb_array_elements(m -> 'plans' -> 0 -> 'versions') v),
  'Only the owner''s own draft is editable for that owner');
SELECT pg_temp.ok((SELECT v -> 'limits' -> 'fa_seats' ->> 'limit' = '12'
  FROM fa_matrix, jsonb_array_elements(m -> 'plans' -> 0 -> 'versions') v WHERE v ->> 'id' = (SELECT id::text FROM fa_owner_version)),
  'The matrix returns version limits');
SELECT pg_temp.ok((SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(m -> 'dependencies') d
  WHERE d ->> 'featureKey' = 'fa_addon' AND d ->> 'kind' = 'requires') FROM fa_matrix), 'The matrix returns dependencies');
SELECT pg_temp.ok((SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(m -> 'history') h
  WHERE h ->> 'action' = 'plan.limits_updated' AND h ? 'before' AND h ? 'after') FROM fa_matrix), 'The matrix returns audit history with before/after');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa003', 'aal2');
SELECT pg_temp.ok((public.platform_plan_feature_matrix('pro') ->> 'canEdit')::boolean, 'Finance can edit plan features');

-- ---------------------------------------------------------------- rollouts: permissions
SELECT pg_temp.expect_error($$SELECT public.platform_list_feature_rollouts(NULL)$$, '42501', 'Finance cannot read rollouts (owner-only)');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'immediate', NULL, NULL, NULL, NULL, NULL, NULL, 'Finance try')$$,
  '42501', 'Finance cannot change rollouts');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa005', 'aal2');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'immediate', NULL, NULL, NULL, NULL, NULL, NULL, 'Customer try')$$,
  '42501', 'A customer cannot change rollouts');

-- ---------------------------------------------------------------- rollouts: validation
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'killed', NULL, NULL, NULL, NULL, NULL, NULL, 'Kill it')$$,
  '42501', 'A rollout cannot create a global kill switch');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'everyone', NULL, NULL, NULL, NULL, NULL, NULL, 'Bad mode')$$,
  '22023', 'An unknown mode is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('nope', 'immediate', NULL, NULL, NULL, NULL, NULL, NULL, 'Bad key')$$,
  '22023', 'An unknown feature is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'percentage', 101, NULL, NULL, NULL, NULL, NULL, 'Too high')$$,
  '22023', 'A percentage above 100 is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'percentage', NULL, NULL, NULL, NULL, NULL, NULL, 'No pct')$$,
  '22023', 'A percentage rollout needs a percentage');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'scheduled', NULL, NULL, NULL, NULL, now() + interval '2 days', NULL, 'No start')$$,
  '22023', 'A scheduled rollout needs a start');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'scheduled', NULL, NULL, NULL, now() + interval '2 days', now() + interval '1 day', NULL, 'Backwards')$$,
  '22023', 'An end before the start is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'immediate', NULL, NULL, NULL, NULL, now() - interval '1 hour', NULL, 'Past end')$$,
  '22023', 'An end in the past is refused');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'region', NULL, NULL, 'GBR', NULL, NULL, NULL, 'Bad region')$$,
  '22023', 'A region must be a two-letter code');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'allowlist', NULL, '{}', NULL, NULL, NULL, NULL, 'Empty list')$$,
  '22023', 'An allowlist needs at least one organisation');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'allowlist', NULL, ARRAY['00000000-0000-0000-0000-00000000beef']::uuid[], NULL, NULL, NULL, NULL, 'Ghost org')$$,
  '22023', 'An allowlist cannot name an unknown organisation');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'immediate', NULL, NULL, NULL, NULL, NULL, NULL, 'x')$$,
  '22023', 'A rollout needs a reason');

-- ---------------------------------------------------------------- rollouts: create, supersede, history
SELECT pg_temp.ok((public.platform_set_feature_rollout('fa_seats', 'percentage', 25, NULL, NULL, NULL, NULL, NULL, 'Start at a quarter') ->> 'ok')::boolean,
  'An owner starts a percentage rollout');
CREATE TEMP TABLE fa_first AS SELECT * FROM public.feature_rollouts WHERE feature_key = 'fa_seats' ORDER BY created_at DESC LIMIT 1;
GRANT SELECT ON fa_first TO authenticated;
SELECT pg_temp.ok((SELECT percent = 25 AND mode = 'percentage' AND created_by = '00000000-0000-0000-0000-0000000fa001' FROM fa_first),
  'The rollout row records mode, percentage and actor');
SELECT pg_temp.ok((SELECT a.before_state IS NULL AND a.after_state ->> 'percent' = '25' AND a.reason = 'Start at a quarter'
  FROM public.platform_audit a WHERE a.action = 'feature.rollout.set' AND a.entity_id = (SELECT id::text FROM fa_first)),
  'The first rollout is audited with no before state');
SELECT pg_temp.expect_error($$SELECT public.platform_set_feature_rollout('fa_seats', 'percentage', 50, NULL, NULL, NULL, NULL, NULL, 'Stale edit')$$,
  '40001', 'A stale edit (expected no rollout) is refused');
SELECT pg_temp.ok((public.platform_set_feature_rollout('fa_seats', 'region', 90, ARRAY['00000000-0000-0000-0000-0000000fac01']::uuid[], ' in ',
  NULL, NULL, (SELECT id FROM fa_first), 'Move to India') ->> 'supersedes') = (SELECT id::text FROM fa_first),
  'An edit with the current id supersedes the previous rollout');
SELECT pg_temp.ok((SELECT mode = 'region' AND target_region = 'IN' AND percent = 100 AND allowlist = '{}'
  FROM public.feature_rollouts WHERE feature_key = 'fa_seats' ORDER BY created_at DESC, id DESC LIMIT 1),
  'Region is normalised; irrelevant percentage and allowlist are not stored');
SELECT pg_temp.ok((SELECT a.before_state ->> 'id' = (SELECT id::text FROM fa_first) AND a.after_state ->> 'mode' = 'region'
  FROM public.platform_audit a WHERE a.action = 'feature.rollout.set' ORDER BY a.id DESC LIMIT 1),
  'The superseding rollout is audited with the previous row as before state');
SELECT pg_temp.ok((public.platform_set_feature_rollout('fa_base', 'allowlist', NULL,
  ARRAY['00000000-0000-0000-0000-0000000fac01', '00000000-0000-0000-0000-0000000fac01']::uuid[], NULL, NULL, NULL, NULL, 'Pilot') ->> 'ok')::boolean,
  'An owner starts an allowlist rollout');
SELECT pg_temp.ok((SELECT cardinality(allowlist) = 1 FROM public.feature_rollouts WHERE feature_key = 'fa_base' ORDER BY created_at DESC LIMIT 1),
  'Allowlist entries are de-duplicated');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.feature_rollouts WHERE mode = 'killed'), 'No kill switch was written by rollout administration');

CREATE TEMP TABLE fa_list AS SELECT public.platform_list_feature_rollouts('fa_seats') AS r;
GRANT SELECT ON fa_list TO authenticated;
SELECT pg_temp.ok((SELECT (r ->> 'canManage')::boolean AND jsonb_array_length(r -> 'features') = 1
  AND r -> 'features' -> 0 -> 'current' ->> 'mode' = 'region'
  AND NOT (r -> 'features' -> 0 ->> 'killSwitch')::boolean FROM fa_list), 'The list returns the current rollout per feature');
SELECT pg_temp.ok((SELECT jsonb_array_length(r -> 'history') = 2 AND r -> 'history' -> 0 ->> 'mode' = 'region'
  AND jsonb_array_length(r -> 'audit') = 2 FROM fa_list), 'A feature''s history and audit are returned newest first');

-- Kill switches come from the approval workflow and are surfaced, never written, here.
SELECT pg_temp.act(NULL, NULL);
INSERT INTO public.entitlement_overrides (feature_key, scope, source, effect, reason, approval_status)
VALUES ('fa_seats', 'global', 'kill_switch', 'deny', 'Approved emergency stop', 'approved');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
SELECT pg_temp.ok((public.platform_list_feature_rollouts('fa_seats') -> 'features' -> 0 ->> 'killSwitch')::boolean,
  'An approved kill switch is reported on the rollout list');

-- ---------------------------------------------------------------- grants
SELECT pg_temp.act(NULL, NULL);
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, uuid, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.platform_update_plan_version_limits(uuid, jsonb, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.platform_plan_feature_matrix(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.platform_list_feature_rollouts(text)', 'EXECUTE'),
  'Anonymous callers cannot execute the feature admin RPCs');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'private.apply_plan_limit_changes(uuid, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.plan_dependency_issues(uuid, text[])', 'EXECUTE'),
  'Signed-in users cannot call the private helpers directly');
SELECT pg_temp.ok(to_regprocedure('public.platform_set_plan_feature(uuid, text, boolean, bigint, text)') IS NULL,
  'The duplicate PR plan-feature RPC does not exist');
SELECT pg_temp.ok((SELECT bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=""'])
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname, p.proname) IN (('public', 'platform_draft_plan_limits'), ('public', 'platform_update_plan_version_limits'),
    ('public', 'platform_plan_feature_matrix'), ('public', 'platform_set_feature_rollout'), ('public', 'platform_list_feature_rollouts'),
    ('private', 'apply_plan_limit_changes'), ('private', 'plan_dependency_issues'))),
  'Every feature admin function is SECURITY DEFINER with an empty search_path');

-- The grant actually works for a signed-in owner through the authenticated role.
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
SET ROLE authenticated;
SELECT pg_temp.ok((public.platform_list_feature_rollouts(NULL) ->> 'canManage')::boolean, 'An owner calls the list RPC as the authenticated role');
RESET ROLE;

-- A kill-switch row never becomes the "current" rollout that edits must match.
SELECT pg_temp.act(NULL, NULL);
INSERT INTO public.feature_rollouts (feature_key, mode, reason) VALUES ('fa_base', 'killed', 'Legacy kill row');
SELECT pg_temp.act('00000000-0000-0000-0000-0000000fa001', 'aal2');
SELECT pg_temp.ok((public.platform_set_feature_rollout('fa_base', 'trial', NULL, NULL, NULL, NULL, NULL,
  (SELECT (public.platform_list_feature_rollouts('fa_base') -> 'features' -> 0 -> 'current' ->> 'id')::uuid), 'Trial only') ->> 'ok')::boolean,
  'Edits match the listed current rollout even when a kill-switch row is newer');
SELECT pg_temp.ok((public.platform_list_feature_rollouts('fa_base') -> 'features' -> 0 ->> 'killSwitch')::boolean,
  'The kill switch stays active after a rollout edit');
