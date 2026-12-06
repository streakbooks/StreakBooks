-- Platform access administration on the FULL migration replay: built-in role decisions are
-- unchanged, custom roles validate against the catalogue (including approvals.*), only owners
-- change roles, assignments take effect, and the audit search is permission-protected.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _state text, _msg text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state OR (_msg IS NOT NULL AND position(_msg IN SQLERRM) = 0) THEN
      RAISE EXCEPTION 'FAIL %: expected % "%" got % (%)', _l, _state, _msg, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected % but succeeded', _l, _state;
END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _aal text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal,
    'session_id', ('e' || substr(_uid::text, 2))::uuid, 'iat', extract(epoch from now())::bigint)::text, false) $$;
-- Permissions granted to the current claims, over the full catalogue.
CREATE FUNCTION pg_temp.granted() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM (
    SELECT x ->> 'key' AS k FROM jsonb_array_elements(private.platform_permission_catalogue()) x) c
   WHERE private.platform_can(c.k) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email)
  SELECT ('da000000-0000-4000-8000-0000000000' || x)::uuid, x || '@access.test'
    FROM unnest(ARRAY['f1', 'f2', 'f3', 'b1', 'a1']) x;
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal2' FROM auth.users WHERE email LIKE '%@access.test';
INSERT INTO public.profiles (id, full_name, email)
  SELECT id, initcap(split_part(email, '@', 1)) || ' Staff', email FROM auth.users WHERE email LIKE '%@access.test'
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.platform_roles (user_id, role) VALUES
  ('da000000-0000-4000-8000-0000000000f1', 'platform_owner'),
  ('da000000-0000-4000-8000-0000000000f2', 'platform_finance'),
  ('da000000-0000-4000-8000-0000000000f3', 'platform_support');
SELECT set_config('linkbooks.trusted', 'off', false);

-- Built-in decisions are exactly what they were.
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.ok(pg_temp.granted() = ARRAY['approvals.view', 'billing.manage', 'billing.view', 'overview.view', 'subscriptions.view'],
  'Finance keeps exactly its five permissions');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.ok(pg_temp.granted() = ARRAY['businesses.view', 'firms.view', 'notifications.view', 'overview.view', 'support.manage',
  'support.view', 'users.view'], 'Support keeps exactly its seven permissions');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok(cardinality(pg_temp.granted()) = 30 AND private.platform_can('anything.else'),
  'Owners keep every permission');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal1');
SELECT pg_temp.ok(cardinality(pg_temp.granted()) = 0, 'Without MFA nobody has platform permissions');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.ok(cardinality(pg_temp.granted()) = 0, 'A user with no role has no platform permissions');

-- Access overview.
SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f3', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_access_overview()$$, '42501', NULL, 'Support cannot open access administration');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_access_overview() -> 'builtinRoles' -> 1 ->> 'role') = 'platform_finance'
  AND jsonb_array_length(public.platform_access_overview() -> 'builtinRoles' -> 1 -> 'permissions') = 5
  AND jsonb_array_length(public.platform_access_overview() -> 'catalogue') = 30,
  'The page shows the catalogue and the built-in lists the database enforces');

-- Custom roles.
SELECT pg_temp.err($$SELECT public.platform_save_role(NULL, 'Bad role', '["billing.view","made.up"]', 'Bad')$$, '22023', 'Unknown',
  'Unknown permissions are refused');
SELECT pg_temp.err($$SELECT public.platform_save_role(NULL, 'Escalation', '["roles.manage"]', 'Bad')$$, '22023', 'cannot be delegated',
  'Role management cannot be delegated');
SELECT pg_temp.err($$SELECT public.platform_save_role(NULL, 'Empty', '[]', 'Bad')$$, '22023', 'at least one',
  'A role needs a permission');
SELECT pg_temp.ok((public.platform_save_role(NULL, 'Approvals desk', '["approvals.view","approvals.manage","overview.view"]', 'Second-person approvals')
  -> 'permissions') ? 'approvals.manage', 'A custom role can now grant approvals permissions');
SELECT pg_temp.err($$SELECT public.platform_save_role(NULL, 'approvals DESK', '["overview.view"]', 'Duplicate')$$, '23505', NULL,
  'Role names are unique');
RESET ROLE;
CREATE TEMP TABLE desk AS SELECT id FROM public.platform_custom_roles WHERE name = 'Approvals desk';
GRANT SELECT ON desk TO authenticated;

SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_assign_role('da000000-0000-4000-8000-0000000000b1', (SELECT id FROM desk), 'Finance try')$$,
  '42501', NULL, 'Finance cannot assign roles');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_assign_role('da000000-0000-4000-8000-0000000000b1', (SELECT id FROM desk), 'Joined approvals desk')
  ->> 'id') IS NOT NULL, 'An owner assigns a custom role');
SELECT pg_temp.err($$SELECT public.platform_assign_role('da000000-0000-4000-8000-0000000000b1', (SELECT id FROM desk), 'Twice')$$,
  '23505', NULL, 'A role is assigned once per user');
RESET ROLE;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.ok(pg_temp.granted() = ARRAY['approvals.manage', 'approvals.view', 'overview.view'],
  'The assigned role grants exactly its permissions');
SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_access_overview() -> 'staff') s
  WHERE s ->> 'email' = 'b1@access.test' AND s -> 'customRoles' -> 0 ->> 'name' = 'Approvals desk' AND NOT (s ->> 'mfa')::boolean),
  'Staff list shows custom roles and MFA status');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_access_overview() -> 'history') h
  WHERE h ->> 'action' = 'role.save' AND h ->> 'entityLabel' = 'Approvals desk'
    AND jsonb_typeof(h -> 'changes' -> 'added') = 'array')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_access_overview() -> 'history') h
  WHERE h ->> 'action' = 'role.assign' AND h ->> 'entityLabel' IS NOT NULL)
  AND (SELECT bool_and(s ? 'lastActiveAt') FROM jsonb_array_elements(public.platform_access_overview() -> 'staff') s),
  'Access history names the role or person and lists permission changes; staff rows show last activity');
SELECT pg_temp.ok((public.platform_revoke_role_assignment(
  (SELECT (s -> 'customRoles' -> 0 ->> 'assignmentId')::uuid FROM jsonb_array_elements(public.platform_access_overview() -> 'staff') s
    WHERE s ->> 'email' = 'b1@access.test'), 'Left the desk') ->> 'revoked')::boolean, 'An owner revokes the assignment');
RESET ROLE;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000b1', 'aal2');
SELECT pg_temp.ok(cardinality(pg_temp.granted()) = 0, 'Revoking removes the permissions');

-- Audit search.
SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok((public.platform_audit_search('security', NULL, NULL, NULL, NULL, 0) ->> 'total')::int >= 3
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_audit_search('security', 'role.', NULL, NULL, NULL, 0) -> 'rows') r
              WHERE r ->> 'action' = 'role.assign' AND r ->> 'reason' = 'Joined approvals desk'),
  'Role changes appear under security events with their reasons');
SELECT pg_temp.ok((public.platform_audit_search(NULL, NULL, 'F1 Staff', NULL, NULL, 0) ->> 'total')::int >= 3
  AND (public.platform_audit_search(NULL, NULL, 'nobody here', NULL, NULL, 0) ->> 'total')::int = 0,
  'The audit log filters by actor');
SELECT pg_temp.err($$SELECT public.platform_audit_search('nonsense', NULL, NULL, NULL, NULL, 0)$$, '22023', NULL,
  'Unknown categories are refused');
-- Worker events are a separate "system" category, hidden from the default view.
RESET ROLE;
SELECT private.platform_log('job.succeed', 'platform_job', gen_random_uuid()::text, NULL, '{}'::jsonb, 'Legacy worker row');
SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_audit_search(NULL, NULL, NULL, NULL, NULL, 0) -> 'rows') r
                              WHERE r ->> 'action' LIKE 'job.%')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_audit_search('system', NULL, NULL, NULL, NULL, 0) -> 'rows') r
              WHERE r ->> 'action' = 'job.succeed' AND r ->> 'category' = 'system'),
  'Worker events appear only under the system category');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_audit_search('security', 'role.save', NULL, NULL, NULL, 0) -> 'rows') r
                          WHERE r ->> 'entityLabel' = 'Approvals desk'),
  'Audit rows carry a readable record label');
SELECT pg_temp.ok(NOT (public.platform_audit_search(NULL, NULL, NULL, NULL, NULL, 0) ->> 'totalCapped')::boolean,
  'Small result sets report an exact total');
SELECT pg_temp.ok((public.platform_audit_search(NULL, 'role\_', NULL, NULL, NULL, 0) ->> 'total')::int = 0,
  'Action filters treat wildcard characters literally');
RESET ROLE;
SELECT pg_temp.ok(position('job.succeed' IN pg_get_functiondef('private.platform_worker_tick()'::regprocedure)) = 0
  AND position('job.fail' IN pg_get_functiondef('private.platform_worker_tick()'::regprocedure)) > 0,
  'The worker no longer audits routine successes but still audits failures');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'platform_audit_staff_date'),
  'Staff searches have a partial index that skips worker events');
SET ROLE authenticated;
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f1', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_audit_search(NULL, NULL, NULL, now(), now() - interval '1 day', 0)$$, '22023', NULL,
  'Reversed date ranges are refused');
SELECT pg_temp.as_user('da000000-0000-4000-8000-0000000000f2', 'aal2');
SELECT pg_temp.err($$SELECT public.platform_audit_search(NULL, NULL, NULL, NULL, NULL, 0)$$, '42501', NULL,
  'Finance cannot search the audit log');
RESET ROLE;
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.platform_audit_search(text, text, text, timestamptz, timestamptz, integer)', 'EXECUTE'),
  'Anonymous callers cannot search the audit log');

BEGIN;
DROP FUNCTION public.platform_access_overview(), public.platform_save_role(uuid, text, jsonb, text),
  public.platform_assign_role(uuid, uuid, text), public.platform_revoke_role_assignment(uuid, text),
  public.platform_audit_search(text, text, text, timestamptz, timestamptz, integer);
SELECT pg_temp.ok(to_regprocedure('public.platform_access_overview()') IS NULL, 'The documented function rollback runs');
ROLLBACK;
