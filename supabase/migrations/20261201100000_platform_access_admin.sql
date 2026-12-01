-- Platform access administration: one permission catalogue, built-in role permissions in one
-- place, audited custom-role management, and an audit-log search for Settings and Audit.
--
-- Behaviour notes:
-- * private.platform_can keeps exactly the same decisions. The built-in role lists move into
--   private.builtin_role_permissions(role), which platform_can now reads, so the admin page shows
--   the same lists the database enforces.
-- * Fix: platform_mutate('role.save') validated custom-role permissions with a pattern that
--   omitted approvals.*, so no custom role could be granted approvals.view/manage even though
--   the console lists them. The new platform_save_role validates against the catalogue instead.
--   platform_mutate is unchanged.
-- * Only a platform owner can define, assign or revoke roles (as before). Built-in roles are
--   shown read-only; nothing here grants or removes platform_owner/finance/support.
--
-- Rollback: re-create private.platform_can from 20261102120000_entitlement_price_book.sql, then
--   DROP FUNCTION public.platform_access_overview(), public.platform_save_role(uuid, text, jsonb, text),
--     public.platform_assign_role(uuid, uuid, text), public.platform_revoke_role_assignment(uuid, text),
--     public.platform_audit_search(text, text, text, timestamptz, timestamptz, integer),
--     private.builtin_role_permissions(text), private.platform_permission_catalogue();

CREATE OR REPLACE FUNCTION private.platform_permission_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_agg(jsonb_build_object('key', k, 'area', a, 'label', l, 'privileged', k LIKE '%.manage') ORDER BY o)
  FROM (VALUES
    (1, 'overview.view', 'Overview', 'See platform overview and metrics'),
    (2, 'businesses.view', 'Customers', 'See organisations and their teams'),
    (3, 'businesses.manage', 'Customers', 'Create organisations, change status and memberships'),
    (4, 'firms.view', 'Customers', 'See accounting firms'),
    (5, 'firms.manage', 'Customers', 'Change accounting firms and their members'),
    (6, 'users.view', 'Customers', 'See users, emails, sign-in and MFA status'),
    (7, 'users.manage', 'Customers', 'Suspend users and revoke sessions'),
    (8, 'support.view', 'Customers', 'See service cases and support access'),
    (9, 'support.manage', 'Customers', 'Open cases and request support access'),
    (10, 'subscriptions.view', 'Subscriptions', 'See subscriptions, entitlements and usage'),
    (11, 'billing.view', 'Billing', 'See prices, payments, invoices and revenue'),
    (12, 'billing.manage', 'Billing', 'Change plans, prices, add-ons, promotions, offers and subscriptions'),
    (13, 'approvals.view', 'Approvals', 'See requests waiting for a second person'),
    (14, 'approvals.manage', 'Approvals', 'Approve or reject high-risk requests'),
    (15, 'features.view', 'Product', 'See features, industries and rollouts'),
    (16, 'features.manage', 'Product', 'Change features, industries, rollouts and kill switches'),
    (17, 'accounting.view', 'Product', 'See country accounting defaults'),
    (18, 'accounting.manage', 'Product', 'Change country accounting defaults'),
    (19, 'integrations.view', 'Product', 'See integrations'),
    (20, 'integrations.manage', 'Product', 'Change integrations'),
    (21, 'api.view', 'Product', 'See API policies'),
    (22, 'api.manage', 'Product', 'Change API policies and keys'),
    (23, 'monitoring.view', 'Operations', 'See system health, incidents and jobs'),
    (24, 'notifications.view', 'Settings', 'See announcements'),
    (25, 'notifications.manage', 'Settings', 'Publish announcements'),
    (26, 'settings.view', 'Settings', 'See system settings'),
    (27, 'settings.manage', 'Settings', 'Change system settings'),
    (28, 'roles.view', 'Settings', 'See roles, assignments and staff access'),
    (29, 'roles.manage', 'Settings', 'Reserved: only platform owners change roles'),
    (30, 'audit.view', 'Settings', 'Search the administrative audit log')
  ) AS c(o, k, a, l);
$$;

CREATE OR REPLACE FUNCTION private.builtin_role_permissions(_role text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE _role
    WHEN 'platform_owner' THEN ARRAY(SELECT x ->> 'key' FROM jsonb_array_elements(private.platform_permission_catalogue()) x)
    WHEN 'platform_finance' THEN ARRAY['overview.view', 'subscriptions.view', 'billing.view', 'billing.manage', 'approvals.view']
    WHEN 'platform_support' THEN ARRAY['overview.view', 'businesses.view', 'users.view', 'firms.view', 'support.view',
                                       'support.manage', 'notifications.view']
    ELSE ARRAY[]::text[] END;
$$;

-- Same decisions as before: owners may do anything; finance and support use their lists.
CREATE OR REPLACE FUNCTION private.platform_can(_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(auth.jwt()->>'aal' = 'aal2' AND private.platform_session_ok() AND (
 public.platform_role() = 'platform_owner'
 OR (public.platform_role() IN ('platform_finance', 'platform_support')
     AND _permission = ANY (private.builtin_role_permissions(public.platform_role())))
 OR EXISTS(SELECT 1 FROM public.platform_role_assignments a JOIN public.platform_custom_roles r ON r.id = a.role_id
 WHERE a.user_id = auth.uid() AND r.scope = 'platform' AND a.scope_id IS NULL AND _permission = ANY(r.permissions))
 ), false);
$$;
REVOKE ALL ON FUNCTION private.platform_permission_catalogue(), private.builtin_role_permissions(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.platform_access_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_platform('roles.view');
  RETURN jsonb_build_object(
    'canManage', public.platform_role() = 'platform_owner',
    'me', auth.uid(),
    'catalogue', private.platform_permission_catalogue(),
    'builtinRoles', (SELECT jsonb_agg(jsonb_build_object('role', r, 'label', l,
        'permissions', to_jsonb(private.builtin_role_permissions(r)),
        'holders', (SELECT count(*) FROM public.platform_roles p WHERE p.role = r)) ORDER BY o)
      FROM (VALUES (1, 'platform_owner', 'Platform owner'), (2, 'platform_finance', 'Finance'),
                   (3, 'platform_support', 'Support')) v(o, r, l)),
    'customRoles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name,
        'permissions', to_jsonb(r.permissions), 'createdAt', r.created_at,
        'assignments', (SELECT count(*) FROM public.platform_role_assignments a WHERE a.role_id = r.id))
        ORDER BY r.name) FROM public.platform_custom_roles r WHERE r.scope = 'platform'), '[]'::jsonb),
    'staff', coalesce((SELECT jsonb_agg(s ORDER BY s ->> 'name') FROM (
        SELECT jsonb_build_object('userId', u.id, 'name', coalesce(nullif(p.full_name, ''), u.email), 'email', u.email,
          'builtinRole', (SELECT r.role FROM public.platform_roles r WHERE r.user_id = u.id),
          'customRoles', coalesce((SELECT jsonb_agg(jsonb_build_object('assignmentId', a.id, 'roleId', c.id, 'name', c.name,
              'assignedAt', a.created_at) ORDER BY c.name)
            FROM public.platform_role_assignments a JOIN public.platform_custom_roles c ON c.id = a.role_id
           WHERE a.user_id = u.id AND c.scope = 'platform'), '[]'::jsonb),
          'mfa', EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = u.id AND f.status = 'verified'),
          'status', coalesce((SELECT x.status FROM public.platform_user_controls x WHERE x.user_id = u.id), 'active'),
          'lastSignInAt', u.last_sign_in_at) AS s
          FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
         WHERE EXISTS (SELECT 1 FROM public.platform_roles r WHERE r.user_id = u.id)
            OR EXISTS (SELECT 1 FROM public.platform_role_assignments a JOIN public.platform_custom_roles c ON c.id = a.role_id
                        WHERE a.user_id = u.id AND c.scope = 'platform')) x), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'entityId', h.entity_id,
        'reason', h.reason, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = h.actor_user_id),
        'at', h.created_at) ORDER BY h.created_at DESC, h.id DESC)
      FROM (SELECT * FROM public.platform_audit a WHERE a.action LIKE 'role.%' OR a.action LIKE 'user.%'
             ORDER BY a.created_at DESC, a.id DESC LIMIT 200) h), '[]'::jsonb));
END $$;

CREATE FUNCTION public.platform_save_role(_id uuid, _name text, _permissions jsonb, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row public.platform_custom_roles%ROWTYPE;
  after_row public.platform_custom_roles%ROWTYPE;
  keys text[];
  v_id uuid := _id;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('roles.view');
  IF public.platform_role() IS DISTINCT FROM 'platform_owner' THEN
    RAISE EXCEPTION 'Only a platform owner can define roles' USING ERRCODE = '42501';
  END IF;
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  IF char_length(btrim(coalesce(_name, ''))) NOT BETWEEN 3 AND 60 THEN
    RAISE EXCEPTION 'Role names are 3-60 characters' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(coalesce(_permissions, 'null'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Permissions must be a list' USING ERRCODE = '22023';
  END IF;
  keys := ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(_permissions) x ORDER BY x);
  IF cardinality(keys) = 0 THEN
    RAISE EXCEPTION 'Choose at least one permission' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(keys) k WHERE NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(private.platform_permission_catalogue()) c WHERE c ->> 'key' = k)) THEN
    RAISE EXCEPTION 'Unknown platform permission' USING ERRCODE = '22023';
  END IF;
  IF 'roles.manage' = ANY (keys) THEN
    RAISE EXCEPTION 'Role management stays with platform owners and cannot be delegated' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_custom_roles r WHERE lower(r.name) = lower(btrim(_name)) AND r.scope = 'platform'
              AND r.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'A platform role with that name already exists' USING ERRCODE = '23505';
  END IF;
  IF v_id IS NOT NULL THEN
    SELECT * INTO before_row FROM public.platform_custom_roles WHERE id = v_id FOR UPDATE;
    IF NOT FOUND OR before_row.scope <> 'platform' THEN RAISE EXCEPTION 'Role not found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.platform_custom_roles SET name = btrim(_name), permissions = keys WHERE id = v_id RETURNING * INTO after_row;
  ELSE
    INSERT INTO public.platform_custom_roles (id, name, scope, permissions)
    VALUES (gen_random_uuid(), btrim(_name), 'platform', keys) RETURNING * INTO after_row;
  END IF;
  PERFORM private.platform_log('role.save', 'platform_custom_role', after_row.id::text,
    CASE WHEN before_row.id IS NULL THEN NULL ELSE to_jsonb(before_row) END, to_jsonb(after_row), why);
  RETURN jsonb_build_object('id', after_row.id, 'name', after_row.name, 'permissions', to_jsonb(after_row.permissions));
END $$;

CREATE FUNCTION public.platform_assign_role(_user_id uuid, _role_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.platform_custom_roles%ROWTYPE;
  v_row public.platform_role_assignments%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('roles.view');
  IF public.platform_role() IS DISTINCT FROM 'platform_owner' THEN
    RAISE EXCEPTION 'Only a platform owner can assign roles' USING ERRCODE = '42501';
  END IF;
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  SELECT * INTO r FROM public.platform_custom_roles WHERE id = _role_id AND scope = 'platform';
  IF NOT FOUND THEN RAISE EXCEPTION 'Role not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_role_assignments a WHERE a.user_id = _user_id AND a.role_id = _role_id) THEN
    RAISE EXCEPTION 'The user already has this role' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.platform_role_assignments (user_id, role_id, scope_id) VALUES (_user_id, _role_id, NULL)
  RETURNING * INTO v_row;
  PERFORM private.platform_log('role.assign', 'platform_role_assignment', v_row.id::text, NULL,
    to_jsonb(v_row) || jsonb_build_object('roleName', r.name), why);
  RETURN jsonb_build_object('id', v_row.id);
END $$;

CREATE FUNCTION public.platform_revoke_role_assignment(_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row public.platform_role_assignments%ROWTYPE;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('roles.view');
  IF public.platform_role() IS DISTINCT FROM 'platform_owner' THEN
    RAISE EXCEPTION 'Only a platform owner can revoke roles' USING ERRCODE = '42501';
  END IF;
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.platform_role_assignments WHERE id = _id RETURNING * INTO before_row;
  IF before_row.id IS NULL THEN RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.platform_log('role.revoke', 'platform_role_assignment', _id::text, to_jsonb(before_row), NULL, why);
  RETURN jsonb_build_object('id', _id, 'revoked', true);
END $$;

-- Audit log search for Settings and Audit (newest first, 50 per page).
CREATE FUNCTION public.platform_audit_search(_category text, _action text, _actor text, _from timestamptz,
  _to timestamptz, _page integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  page integer := greatest(coalesce(_page, 0), 0);
BEGIN
  PERFORM private.require_platform('audit.view');
  IF _category IS NOT NULL AND _category NOT IN ('security', 'configuration', 'commercial', 'customers', 'support') THEN
    RAISE EXCEPTION 'Unknown audit category' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(_action, '')) > 80 OR char_length(coalesce(_actor, '')) > 80 THEN
    RAISE EXCEPTION 'Filters are limited to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _to < _from THEN
    RAISE EXCEPTION 'The end of the range is before its start' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH filtered AS (
      SELECT a.*, p.full_name AS actor_name,
        CASE
          WHEN a.action ~ '^(role|user|session|support_grant|api_key)\.' OR a.entity_type IN ('platform_custom_role', 'platform_role_assignment') THEN 'security'
          WHEN a.entity_type IN ('industry', 'feature', 'plan', 'plan_version', 'feature_rollout', 'settings') OR a.action ~ '^(industry|feature|plan|price|pricing|rollout|settings)\.' THEN 'configuration'
          WHEN a.entity_type IN ('coupon', 'billing_addon', 'company_addon', 'commercial_offer', 'company_subscription') OR a.action ~ '^(coupon|addon|offer|subscription)\.' THEN 'commercial'
          WHEN a.action ~ '^(case|support)\.' THEN 'support'
          ELSE 'customers' END AS category
        FROM public.platform_audit a LEFT JOIN public.profiles p ON p.id = a.actor_user_id
       WHERE (_action IS NULL OR a.action ILIKE replace(replace(_action, '%', '\%'), '_', '\_') || '%')
         AND (_actor IS NULL OR p.full_name ILIKE '%' || replace(replace(_actor, '%', '\%'), '_', '\_') || '%')
         AND (_from IS NULL OR a.created_at >= _from) AND (_to IS NULL OR a.created_at < _to)),
    chosen AS (SELECT * FROM filtered WHERE _category IS NULL OR filtered.category = _category)
    SELECT jsonb_build_object('total', (SELECT count(*) FROM chosen), 'page', page, 'pageSize', 50,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'action', c.action, 'category', c.category,
          'entityType', c.entity_type, 'entityId', c.entity_id, 'reason', c.reason, 'actor', c.actor_name,
          'before', c.before_state, 'after', c.after_state, 'at', c.created_at, 'rowHash', c.row_hash)
          ORDER BY c.created_at DESC, c.id DESC)
        FROM (SELECT * FROM chosen ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET page * 50) c), '[]'::jsonb)));
END $$;

REVOKE ALL ON FUNCTION public.platform_access_overview(), public.platform_save_role(uuid, text, jsonb, text),
  public.platform_assign_role(uuid, uuid, text), public.platform_revoke_role_assignment(uuid, text),
  public.platform_audit_search(text, text, text, timestamptz, timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_access_overview(), public.platform_save_role(uuid, text, jsonb, text),
  public.platform_assign_role(uuid, uuid, text), public.platform_revoke_role_assignment(uuid, text),
  public.platform_audit_search(text, text, text, timestamptz, timestamptz, integer) TO authenticated;
