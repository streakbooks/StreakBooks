-- PR #126 smoke on the FULL migration replay (production-equivalent schema and helpers):
-- real platform_role()/platform_can()/platform_session_ok() with auth.sessions, MFA (aal) claims,
-- calls made as the `authenticated` role so grants and RLS apply. Synthetic users only.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _state text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state THEN RAISE EXCEPTION 'FAIL %: expected % got % (%)', _l, _state, SQLSTATE, SQLERRM; END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected % but succeeded', _l, _state;
END $$;
-- Signed-in session: user id, aal level and a live auth.sessions row id.
CREATE FUNCTION pg_temp.as_user(_uid uuid, _aal text, _session uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal,
    'session_id', _session, 'iat', extract(epoch from now())::bigint)::text, false) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.err(text, text, text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner1@smoke.test'), ('a0000000-0000-4000-8000-000000000002', 'owner2@smoke.test'),
  ('a0000000-0000-4000-8000-000000000003', 'finance@smoke.test'), ('a0000000-0000-4000-8000-000000000004', 'support@smoke.test'),
  ('a0000000-0000-4000-8000-000000000005', 'customer@smoke.test');
INSERT INTO auth.sessions (id, user_id, aal) SELECT ('b' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@smoke.test';
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'platform_owner'), ('a0000000-0000-4000-8000-000000000002', 'platform_owner'),
  ('a0000000-0000-4000-8000-000000000003', 'platform_finance'), ('a0000000-0000-4000-8000-000000000004', 'platform_support');
CREATE TEMP TABLE smoke_ids AS SELECT
  (SELECT key FROM public.billing_features WHERE metering = 'count' ORDER BY key LIMIT 1) AS metered,
  (SELECT code FROM public.billing_plans p WHERE EXISTS (SELECT 1 FROM public.plan_versions v WHERE v.plan_code = p.code AND v.status = 'published') ORDER BY plan_rank LIMIT 1) AS plan,
  (SELECT count(*) FROM public.plan_version_limits l JOIN public.plan_versions v ON v.id = l.version_id WHERE v.status IN ('published','archived')) AS frozen_rows;
GRANT SELECT ON smoke_ids TO authenticated;
SELECT pg_temp.ok((SELECT metered IS NOT NULL AND plan IS NOT NULL FROM smoke_ids), 'Replay seeds a metered feature and a published plan');

SET ROLE authenticated;
-- Permissions through the real helpers.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'aal1', 'b0000000-0000-4000-8000-000000000001');
SELECT pg_temp.err('SELECT public.platform_plan_feature_matrix(NULL)', '42501', 'Owner without MFA (aal1) is refused');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'aal2', '00000000-0000-4000-8000-00000000dead');
SELECT pg_temp.err('SELECT public.platform_plan_feature_matrix(NULL)', '42501', 'Owner with an unknown session is refused');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'aal2', 'b0000000-0000-4000-8000-000000000004');
SELECT pg_temp.err('SELECT public.platform_plan_feature_matrix(NULL)', '42501', 'Support cannot read plan billing');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000005', 'aal2', 'b0000000-0000-4000-8000-000000000005');
SELECT pg_temp.err('SELECT public.platform_list_feature_rollouts(NULL)', '42501', 'A customer cannot read rollouts');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'aal2', 'b0000000-0000-4000-8000-000000000003');
SELECT pg_temp.ok((public.platform_plan_feature_matrix(NULL) ->> 'canEdit')::boolean, 'Finance with MFA can edit plan features');
SELECT pg_temp.err('SELECT public.platform_list_feature_rollouts(NULL)', '42501', 'Finance cannot read rollouts (owner-only)');

-- Owner: draft from published, edit own draft, published stays immutable.
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'aal2', 'b0000000-0000-4000-8000-000000000001');
SELECT pg_temp.ok(jsonb_array_length(public.platform_plan_feature_matrix(NULL) -> 'plans') > 0, 'Owner reads the plan-feature matrix');
SELECT set_config('smoke.draft', (public.platform_draft_plan_limits((SELECT plan FROM smoke_ids),
  jsonb_build_array(jsonb_build_object('featureKey', (SELECT metered FROM smoke_ids), 'enabled', true, 'limit', 7)), 'Smoke draft') ->> 'versionId'), false);
SELECT pg_temp.ok(current_setting('smoke.draft') <> '', 'Owner creates a draft from the published version');
SELECT pg_temp.ok((public.platform_update_plan_version_limits(current_setting('smoke.draft')::uuid,
  jsonb_build_array(jsonb_build_object('featureKey', (SELECT metered FROM smoke_ids), 'enabled', true, 'limit', 9)), 'Smoke edit') ->> 'changed')::int = 1,
  'Owner edits their own draft in place');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'aal2', 'b0000000-0000-4000-8000-000000000002');
SELECT pg_temp.err(format($$SELECT public.platform_update_plan_version_limits(%L, '[{"featureKey":"x","enabled":true}]', 'Other owner')$$, current_setting('smoke.draft')),
  '42501', 'A second owner cannot edit the first owner''s draft');
SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'aal2', 'b0000000-0000-4000-8000-000000000001');
SELECT pg_temp.err(format($$SELECT public.platform_update_plan_version_limits(%L, %L, 'Edit published')$$,
  (SELECT v.id FROM public.plan_versions v WHERE v.plan_code = (SELECT plan FROM smoke_ids) AND v.status = 'published' LIMIT 1),
  jsonb_build_array(jsonb_build_object('featureKey', (SELECT metered FROM smoke_ids), 'enabled', true, 'limit', 1))),
  '55000', 'A published version is immutable');

-- Rollouts: owner sets and supersedes; kill switch refused; stale edit refused.
SELECT pg_temp.err(format($$SELECT public.platform_set_feature_rollout(%L, 'killed', NULL, NULL, NULL, NULL, NULL, NULL, 'Kill')$$, (SELECT metered FROM smoke_ids)),
  '42501', 'Rollouts cannot create a kill switch');
SELECT set_config('smoke.roll', (public.platform_set_feature_rollout((SELECT metered FROM smoke_ids), 'percentage', 20, NULL, NULL, NULL, NULL, NULL, 'Smoke rollout') ->> 'id'), false);
SELECT pg_temp.err(format($$SELECT public.platform_set_feature_rollout(%L, 'percentage', 30, NULL, NULL, NULL, NULL, NULL, 'Stale')$$, (SELECT metered FROM smoke_ids)),
  '40001', 'A stale rollout edit is refused');
SELECT pg_temp.ok((public.platform_set_feature_rollout((SELECT metered FROM smoke_ids), 'region', NULL, NULL, 'in', NULL, NULL,
  current_setting('smoke.roll')::uuid, 'Smoke region') ->> 'supersedes') = current_setting('smoke.roll'), 'An owner supersedes the rollout with the current id');
SELECT pg_temp.ok((public.platform_list_feature_rollouts((SELECT metered FROM smoke_ids)) -> 'features' -> 0 -> 'current' ->> 'target_region') = 'IN',
  'The rollout list shows the new current rollout');
RESET ROLE;

-- Audit and immutability.
SELECT pg_temp.ok((SELECT count(*) FROM public.platform_audit WHERE action IN ('plan.limits_drafted', 'plan.limits_updated', 'feature.rollout.set')) = 4,
  'Every write produced one audit row (draft, edit, two rollouts)');
SELECT pg_temp.ok((SELECT count(*) FROM public.plan_version_limits l JOIN public.plan_versions v ON v.id = l.version_id WHERE v.status IN ('published','archived'))
  = (SELECT frozen_rows FROM smoke_ids), 'No published or archived plan limit changed');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.platform_set_feature_rollout(text, text, integer, uuid[], text, timestamptz, timestamptz, uuid, text)', 'EXECUTE'),
  'Anonymous callers cannot change rollouts');
