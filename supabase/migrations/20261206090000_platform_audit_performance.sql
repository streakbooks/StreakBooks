-- Platform audit log: fast search, no routine-job noise, customer offer decisions recorded.
--
-- Found in production QA (6 Dec 2026): 97,601 of 97,627 platform_audit rows were `job.succeed` entries
-- written by the scheduled worker (~3,000 a day), so an unfiltered audit search counted and sorted the
-- whole table and hit the statement timeout, and staff actions were buried.
--
-- 1. The worker no longer writes `job.succeed` to the audit log. Successful runs are already recorded in
--    public.platform_job_runs; failures (`job.fail`) are still audited. Existing rows stay: the audit
--    table is append-only and hash-chained, so nothing is deleted or rewritten.
-- 2. platform_audit_search: worker events (`job.*`) form a separate "system" category that is shown only
--    when asked for; staff searches use a partial index; the total is capped at 10,000 (no full count);
--    the actor filter resolves matching people first; each row carries a readable record label.
-- 3. platform_access_overview: access history carries the role or person's name and the permissions added or
--    removed; staff rows carry lastActiveAt (latest sign-in or session refresh), because sign-in alone
--    stays old while a session is kept alive.
-- 4. billing_decide_commercial_offer also writes `offer.accepted` / `offer.rejected` to the platform audit
--    log (actor = the customer user), so an offer's whole lifecycle is in one trail.
--
-- Rollback (behaviour only; no data is changed by this migration):
--   DROP INDEX public.platform_audit_staff_date;
--   re-run the function bodies from 20261105175645_billing_subscription_lifecycle.sql (worker tick),
--   20261201100000_platform_access_admin.sql (audit search) and 20261130250000_commercial_offers.sql
--   (offer decision), and platform_access_overview from 20261201100000_platform_access_admin.sql.

CREATE INDEX IF NOT EXISTS platform_audit_staff_date
  ON public.platform_audit (created_at DESC, id DESC) WHERE action NOT LIKE 'job.%';

CREATE OR REPLACE FUNCTION private.platform_worker_tick() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.platform_jobs; schedule record; count_jobs integer:=0; run_id bigint; output jsonb; code text;
BEGIN
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Scheduled worker requires system execution' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(483925016) THEN RETURN jsonb_build_object('skipped','Worker already running'); END IF;
 IF NOT EXISTS(SELECT 1 FROM private.platform_worker_state WHERE singleton AND enabled) THEN RETURN jsonb_build_object('skipped','Worker disabled'); END IF;
 UPDATE private.platform_worker_state SET started_at=clock_timestamp(),error_code=NULL WHERE singleton;
 FOR schedule IN SELECT * FROM private.platform_job_schedules WHERE next_run_at<=now() ORDER BY kind FOR UPDATE LOOP
  IF NOT EXISTS(SELECT 1 FROM public.platform_jobs WHERE kind=schedule.kind AND origin='schedule' AND status='failed') THEN
  INSERT INTO public.platform_jobs(name,kind,status,created_by,origin) VALUES(schedule.kind,schedule.kind,'queued',NULL,'schedule') ON CONFLICT(name) WHERE status='queued' DO NOTHING;
  END IF;
  UPDATE private.platform_job_schedules SET next_run_at=date_trunc('minute',now())+make_interval(secs=>schedule.interval_seconds) WHERE kind=schedule.kind;
 END LOOP;
 FOR j IN SELECT * FROM public.platform_jobs WHERE status='queued' AND kind IS NOT NULL AND next_run_at<=now() AND attempts<max_attempts ORDER BY next_run_at,created_at,id LIMIT 5 FOR UPDATE SKIP LOCKED LOOP
  UPDATE public.platform_jobs SET status='running',attempts=attempts+1,started_at=clock_timestamp(),finished_at=NULL,last_error=NULL,row_version=row_version+1 WHERE id=j.id RETURNING * INTO j;
  INSERT INTO public.platform_job_runs(job_id,attempt,status) VALUES(j.id,j.attempts,'running') RETURNING id INTO run_id;
  BEGIN
   CASE j.kind WHEN 'expire_support' THEN output:=private.platform_expire_support_jobs(); WHEN 'check_operations' THEN output:=private.platform_check_operations(); WHEN 'billing_lifecycle' THEN output:=billing.run_lifecycle_sweep(); ELSE RAISE EXCEPTION 'Unsupported job handler'; END CASE;
   UPDATE public.platform_jobs SET status='succeeded',finished_at=clock_timestamp(),result=output,row_version=row_version+1 WHERE id=j.id;
   UPDATE public.platform_job_runs SET status='succeeded',finished_at=clock_timestamp(),result=output WHERE id=run_id;
   -- Success is recorded in platform_job_runs only; the admin audit log keeps failures.
  EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS code=RETURNED_SQLSTATE;
   UPDATE public.platform_jobs SET status=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,next_run_at=now()+make_interval(secs=>least(3600,60*power(2,least(attempts-1,6))::integer)),finished_at=clock_timestamp(),last_error='Handler failed ('||code||')',row_version=row_version+1 WHERE id=j.id;
   UPDATE public.platform_job_runs SET status='failed',finished_at=clock_timestamp(),error_code=code WHERE id=run_id;
   PERFORM private.platform_log('job.fail','platform_job',j.id::text,NULL,jsonb_build_object('code',code,'attempt',j.attempts,'retrying',j.attempts<j.max_attempts),'Operational handler failed; details remain redacted');
  END;
  count_jobs:=count_jobs+1;
 END LOOP;
 UPDATE private.platform_worker_state SET finished_at=clock_timestamp(),last_jobs=count_jobs WHERE singleton;
 RETURN jsonb_build_object('processed',count_jobs);
END $$;

CREATE OR REPLACE FUNCTION public.platform_audit_search(_category text, _action text, _actor text, _from timestamptz,
  _to timestamptz, _page integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  page integer := least(greatest(coalesce(_page, 0), 0), 199);
  actor_ids uuid[];
  action_like text := CASE WHEN _action IS NULL THEN NULL
    ELSE replace(replace(replace(_action, '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  found jsonb;
BEGIN
  PERFORM private.require_platform('audit.view');
  IF _category IS NOT NULL AND _category NOT IN ('security', 'configuration', 'commercial', 'customers', 'support', 'system') THEN
    RAISE EXCEPTION 'Unknown audit category' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(_action, '')) > 80 OR char_length(coalesce(_actor, '')) > 80 THEN
    RAISE EXCEPTION 'Filters are limited to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _to < _from THEN
    RAISE EXCEPTION 'The end of the range is before its start' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(coalesce(_actor, '')), '') IS NOT NULL THEN
    SELECT coalesce(array_agg(p.id), '{}') INTO actor_ids FROM public.profiles p
     WHERE p.full_name ILIKE '%' || replace(replace(replace(_actor, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    -- Staff and customer events: partial index on created_at, worker events excluded.
    SELECT a.* FROM public.platform_audit a
     WHERE coalesce(_category, '') <> 'system' AND a.action NOT LIKE 'job.%'
       AND (action_like IS NULL OR a.action ILIKE action_like)
       AND (actor_ids IS NULL OR a.actor_user_id = ANY (actor_ids))
       AND (_from IS NULL OR a.created_at >= _from) AND (_to IS NULL OR a.created_at < _to)
    UNION ALL
    -- Scheduled worker events, only when the "system" category is chosen.
    SELECT a.* FROM public.platform_audit a
     WHERE _category = 'system' AND a.action LIKE 'job.%'
       AND (action_like IS NULL OR a.action ILIKE action_like)
       AND (actor_ids IS NULL OR a.actor_user_id = ANY (actor_ids))
       AND (_from IS NULL OR a.created_at >= _from) AND (_to IS NULL OR a.created_at < _to)),
  categorised AS (
    SELECT b.*,
      CASE
        WHEN b.action LIKE 'job.%' THEN 'system'
        WHEN b.action ~ '^(role|user|session|support_grant|api_key)\.' OR b.entity_type IN ('platform_custom_role', 'platform_role_assignment') THEN 'security'
        WHEN b.entity_type IN ('industry', 'feature', 'plan', 'plan_version', 'billing_plan', 'feature_rollout', 'settings') OR b.action ~ '^(industry|feature|plan|price|pricing|rollout|settings)\.' THEN 'configuration'
        WHEN b.entity_type IN ('coupon', 'billing_addon', 'company_addon', 'commercial_offer', 'company_subscription') OR b.action ~ '^(coupon|addon|offer|subscription)\.' THEN 'commercial'
        WHEN b.action ~ '^(case|support)\.' THEN 'support'
        ELSE 'customers' END AS category
      FROM base b),
  chosen AS (
    SELECT * FROM categorised c WHERE _category IS NULL OR c.category = _category
     ORDER BY c.created_at DESC, c.id DESC LIMIT 10001),
  paged AS (SELECT * FROM chosen ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET page * 50)
  SELECT jsonb_build_object(
      'total', least((SELECT count(*) FROM chosen), 10000),
      'totalCapped', (SELECT count(*) FROM chosen) > 10000,
      'page', page, 'pageSize', 50,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'action', c.action, 'category', c.category,
          'entityType', c.entity_type, 'entityId', c.entity_id,
          'entityLabel', coalesce(
            nullif(c.after_state ->> 'name', ''), nullif(c.before_state ->> 'name', ''),
            nullif(c.after_state ->> 'title', ''), nullif(c.before_state ->> 'title', ''),
            CASE WHEN c.entity_type IN ('company', 'company_subscription') THEN
              (SELECT co.name FROM public.companies co WHERE co.id::text = c.entity_id) END,
            (SELECT co.name FROM public.companies co
              WHERE co.id::text = coalesce(c.after_state ->> 'company_id', c.before_state ->> 'company_id'))),
          'reason', c.reason, 'actor', p.full_name,
          'before', c.before_state, 'after', c.after_state, 'at', c.created_at, 'rowHash', c.row_hash)
          ORDER BY c.created_at DESC, c.id DESC)
        FROM paged c LEFT JOIN public.profiles p ON p.id = c.actor_user_id), '[]'::jsonb))
    INTO found;
  RETURN found;
END $$;

CREATE OR REPLACE FUNCTION public.billing_decide_commercial_offer(_id uuid, _decision text, _note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  before_row billing.commercial_offers%ROWTYPE;
  after_row billing.commercial_offers%ROWTYPE;
  action_name text;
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
  action_name := CASE WHEN _decision = 'accept' THEN 'offer.accepted' ELSE 'offer.rejected' END;
  PERFORM billing.write_audit(action_name, 'commercial_offer', _id::text,
    (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = after_row.company_id),
    to_jsonb(before_row), to_jsonb(after_row), coalesce(after_row.decision_note, 'Customer decision'));
  -- The offer was prepared by staff, so its outcome belongs in the platform audit trail too.
  PERFORM private.platform_log(action_name, 'commercial_offer', _id::text, to_jsonb(before_row), to_jsonb(after_row),
    CASE WHEN char_length(coalesce(after_row.decision_note, '')) >= 3 THEN after_row.decision_note
         ELSE 'Customer decision' END);
  RETURN private.commercial_offer_json(after_row);
END $$;

-- Access overview: readable history and last-active time.
CREATE OR REPLACE FUNCTION public.platform_access_overview() RETURNS jsonb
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
          'lastSignInAt', u.last_sign_in_at,
          -- Sessions refresh without a new sign-in, so "last active" is the latest of the two.
          'lastActiveAt', greatest(u.last_sign_in_at,
            (SELECT max(greatest(se.updated_at, se.refreshed_at::timestamptz, se.created_at))
               FROM auth.sessions se WHERE se.user_id = u.id))) AS s
          FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
         WHERE EXISTS (SELECT 1 FROM public.platform_roles r WHERE r.user_id = u.id)
            OR EXISTS (SELECT 1 FROM public.platform_role_assignments a JOIN public.platform_custom_roles c ON c.id = a.role_id
                        WHERE a.user_id = u.id AND c.scope = 'platform')) x), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'entityId', h.entity_id,
        'entityLabel', coalesce(nullif(h.after_state ->> 'name', ''), nullif(h.before_state ->> 'name', ''),
          (SELECT coalesce(nullif(p.full_name, ''), u.email) FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
            WHERE u.id::text = coalesce(h.after_state ->> 'user_id', h.before_state ->> 'user_id'))),
        'changes', CASE WHEN h.before_state ? 'permissions' OR h.after_state ? 'permissions' THEN jsonb_build_object(
          'added', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(coalesce(h.after_state -> 'permissions', '[]')) x
                     WHERE NOT coalesce(h.before_state -> 'permissions', '[]') ? x), '[]'::jsonb),
          'removed', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(coalesce(h.before_state -> 'permissions', '[]')) x
                     WHERE NOT coalesce(h.after_state -> 'permissions', '[]') ? x), '[]'::jsonb),
          'created', h.before_state IS NULL) END,
        'reason', h.reason, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = h.actor_user_id),
        'at', h.created_at) ORDER BY h.created_at DESC, h.id DESC)
      FROM (SELECT * FROM public.platform_audit a WHERE a.action LIKE 'role.%' OR a.action LIKE 'user.%'
             ORDER BY a.created_at DESC, a.id DESC LIMIT 200) h), '[]'::jsonb));
END $$;
