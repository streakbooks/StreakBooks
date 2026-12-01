-- Platform Admin: overview insights and customer management read models.
--
-- Read-only functions over existing tables. Nothing here writes or changes access. Metric
-- definitions reuse the existing ones: subscription lifecycle counts come from
-- billing.subscription_events (as in platform_billing_analytics), MRR stays in platform_overview,
-- and every count excludes demo companies. Money is only returned to staff with billing.view.
--
-- Rollback: DROP FUNCTION public.platform_overview_insights(), public.platform_customer_directory(text, text, text, text, integer),
--   public.platform_customer_profile(uuid);

CREATE FUNCTION public.platform_overview_insights() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  billing boolean;
  month_start date := date_trunc('month', now())::date;
BEGIN
  PERFORM private.require_platform('overview.view');
  billing := private.platform_can('billing.view');
  RETURN jsonb_build_object(
    'measuredAt', now(),
    'billingVisible', billing,
    -- Trials that ended in the last 90 days: converted (activated) vs expired.
    'trials', jsonb_build_object(
      'active', (SELECT count(*) FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
                  WHERE NOT c.is_demo AND s.status = 'trialing' AND s.trial_ends_at > now()),
      'endingIn7Days', (SELECT count(*) FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
                  WHERE NOT c.is_demo AND s.status = 'trialing' AND s.trial_ends_at > now()
                    AND s.trial_ends_at <= now() + interval '7 days'),
      'converted90', (SELECT count(DISTINCT e.company_id) FROM billing.subscription_events e JOIN public.companies c ON c.id = e.company_id
                  WHERE NOT c.is_demo AND e.event_type = 'activated' AND e.occurred_at >= now() - interval '90 days'),
      'expired90', (SELECT count(DISTINCT e.company_id) FROM billing.subscription_events e JOIN public.companies c ON c.id = e.company_id
                  WHERE NOT c.is_demo AND e.event_type = 'trial_expired' AND e.occurred_at >= now() - interval '90 days')),
    -- Churn: paid subscriptions cancelled in the last 30 days against paid subscriptions today.
    'churn', jsonb_build_object(
      'paidActive', (SELECT count(*) FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
                  WHERE NOT c.is_demo AND s.status IN ('active', 'past_due') AND s.provider IN ('stripe', 'razorpay')),
      'cancelled30', (SELECT count(DISTINCT e.company_id) FROM billing.subscription_events e JOIN public.companies c ON c.id = e.company_id
                  WHERE NOT c.is_demo AND e.event_type = 'cancelled' AND e.occurred_at >= now() - interval '30 days'),
      'scheduledToCancel', (SELECT count(*) FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
                  WHERE NOT c.is_demo AND s.cancel_at_period_end AND s.status IN ('active', 'trialing', 'past_due'))),
    'renewals', coalesce((SELECT jsonb_agg(r ORDER BY r ->> 'renewsAt') FROM (
        SELECT jsonb_build_object('companyId', c.id, 'companyName', c.name, 'planCode', s.plan_code,
          'interval', s.billing_interval, 'renewsAt', s.current_period_end, 'provider', s.provider,
          'currency', CASE WHEN billing THEN s.currency END,
          'amountMinor', CASE WHEN billing THEN s.unit_amount_minor END) AS r
          FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
         WHERE NOT c.is_demo AND s.status = 'active' AND NOT s.cancel_at_period_end
           AND s.current_period_end > now() AND s.current_period_end <= now() + interval '14 days'
         ORDER BY s.current_period_end LIMIT 20) x), '[]'::jsonb),
    'renewalsIn14Days', (SELECT count(*) FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
         WHERE NOT c.is_demo AND s.status = 'active' AND NOT s.cancel_at_period_end
           AND s.current_period_end > now() AND s.current_period_end <= now() + interval '14 days'),
    'paymentFailures', jsonb_build_object(
      'failed30', (SELECT count(*) FROM billing.subscription_events e JOIN public.companies c ON c.id = e.company_id
                    WHERE NOT c.is_demo AND e.event_type = 'payment_failed' AND e.occurred_at >= now() - interval '30 days'),
      'pastDue', coalesce((SELECT jsonb_agg(r) FROM (
          SELECT jsonb_build_object('companyId', c.id, 'companyName', c.name, 'planCode', s.plan_code,
            'provider', s.provider, 'since', s.updated_at,
            'currency', CASE WHEN billing THEN s.currency END,
            'amountMinor', CASE WHEN billing THEN s.unit_amount_minor END) AS r
            FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
           WHERE NOT c.is_demo AND s.status = 'past_due' ORDER BY s.updated_at LIMIT 20) x), '[]'::jsonb)),
    'statuses', coalesce((SELECT jsonb_object_agg(x.status, x.n) FROM (
        SELECT s.status, count(*) AS n FROM public.company_subscriptions s JOIN public.companies c ON c.id = s.company_id
         WHERE NOT c.is_demo GROUP BY s.status) x), '{}'::jsonb),
    'industries', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'businesses', x.n)
        ORDER BY x.n DESC, x.name) FROM (
        SELECT coalesce(c.industry_code, 'unset') AS code, coalesce(i.name, 'Not set') AS name, count(*) AS n
          FROM public.companies c LEFT JOIN public.industries i ON i.code = c.industry_code
         WHERE NOT c.is_demo AND c.archived_at IS NULL GROUP BY 1, 2) x), '[]'::jsonb),
    -- Product adoption: businesses with recorded usage this month, by metered metric.
    'adoption', jsonb_build_object(
      'periodStart', month_start,
      'activeBusinesses', (SELECT count(*) FROM public.companies c WHERE NOT c.is_demo AND c.archived_at IS NULL),
      'metrics', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', x.metric,
          'label', coalesce((SELECT f.label FROM public.billing_features f WHERE f.key = x.metric), x.metric),
          'businesses', x.n, 'quantity', x.q) ORDER BY x.n DESC, x.metric) FROM (
          SELECT u.metric, count(DISTINCT u.company_id) AS n, sum(u.quantity)::bigint AS q
            FROM public.usage_counters u JOIN public.companies c ON c.id = u.company_id
           WHERE NOT c.is_demo AND u.period_start = month_start AND u.quantity > 0 GROUP BY u.metric) x), '[]'::jsonb)),
    'alerts', jsonb_build_object(
      'openIncidents', (SELECT count(*) FROM public.platform_incidents i WHERE i.status = 'open'),
      'openAlerts', (SELECT count(*) FROM public.platform_alert_events a WHERE a.resolved_at IS NULL),
      'failedJobs24h', (SELECT count(*) FROM public.platform_job_runs r WHERE r.status = 'failed'
                          AND r.started_at >= now() - interval '24 hours'),
      'failedWebhooks', (SELECT count(*) FROM public.billing_events e WHERE e.status IN ('failed', 'dead')),
      'pendingApprovals', CASE WHEN private.platform_can('approvals.view') THEN
          (SELECT count(*) FROM public.approval_requests r WHERE r.status = 'pending' AND r.expires_at > now()) END,
      'openServiceCases', CASE WHEN private.platform_can('support.view') THEN
          (SELECT count(*) FROM public.platform_service_cases s WHERE s.status = 'open') END)
  );
END $$;

-- Organisation directory with plan, industry, subscription and team size.
CREATE FUNCTION public.platform_customer_directory(_search text, _status text, _industry text, _plan text, _page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  q text := btrim(coalesce(_search, ''));
  pattern text;
  page integer := greatest(coalesce(_page, 0), 0);
BEGIN
  PERFORM private.require_platform('businesses.view');
  IF char_length(q) > 80 THEN RAISE EXCEPTION 'Search is limited to 80 characters' USING ERRCODE = '22023'; END IF;
  IF _status IS NOT NULL AND _status NOT IN ('active', 'inactive', 'suspended', 'archived', 'demo') THEN
    RAISE EXCEPTION 'Unknown status filter' USING ERRCODE = '22023';
  END IF;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN (
    WITH base AS (
      SELECT c.id, c.name, c.country_code, c.industry_code, c.created_at, c.is_demo, c.archived_at,
        CASE WHEN c.is_demo THEN 'demo' WHEN c.archived_at IS NOT NULL THEN 'archived'
             ELSE coalesce(x.status, 'active') END AS status,
        s.plan_code, s.status AS subscription_status, s.provider, s.trial_ends_at, s.current_period_end
        FROM public.companies c
        LEFT JOIN public.platform_tenant_controls x ON x.company_id = c.id
        LEFT JOIN public.company_subscriptions s ON s.company_id = c.id
       WHERE (q = '' OR c.name ILIKE pattern OR c.id::text = lower(q))
         AND (_industry IS NULL OR c.industry_code = _industry)
         AND (_plan IS NULL OR s.plan_code = _plan)),
    filtered AS (SELECT * FROM base WHERE _status IS NULL OR base.status = _status)
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM filtered),
      'page', page, 'pageSize', 50,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', f.id, 'name', f.name, 'countryCode', f.country_code, 'industryCode', f.industry_code,
          'industryName', (SELECT i.name FROM public.industries i WHERE i.code = f.industry_code),
          'status', f.status, 'planCode', f.plan_code,
          'planName', (SELECT p.name FROM public.billing_plans p WHERE p.code = f.plan_code),
          'subscriptionStatus', f.subscription_status, 'provider', f.provider,
          'trialEndsAt', f.trial_ends_at, 'renewsAt', f.current_period_end, 'createdAt', f.created_at,
          'members', (SELECT count(*) FROM public.company_members m WHERE m.company_id = f.id AND m.status = 'active'),
          'lastSignInAt', (SELECT max(u.last_sign_in_at) FROM public.company_members m JOIN auth.users u ON u.id = m.user_id
                            WHERE m.company_id = f.id AND m.status = 'active'))
          ORDER BY f.created_at DESC, f.id)
        FROM (SELECT * FROM filtered ORDER BY created_at DESC, id LIMIT 50 OFFSET page * 50) f), '[]'::jsonb),
      'industries', coalesce((SELECT jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name) ORDER BY i.name)
          FROM public.industries i), '[]'::jsonb),
      'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name) ORDER BY p.sort_order, p.code)
          FROM public.billing_plans p), '[]'::jsonb)));
END $$;

-- One business: facts, team, subscription, usage, support, activity and administrative audit.
-- Each section is included only when the caller has the permission that section needs.
CREATE FUNCTION public.platform_customer_profile(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  co public.companies%ROWTYPE;
  billing boolean;
  users_view boolean;
BEGIN
  PERFORM private.require_platform('businesses.view');
  SELECT * INTO co FROM public.companies c WHERE c.id = _company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown business' USING ERRCODE = 'P0002'; END IF;
  billing := private.platform_can('billing.view');
  users_view := private.platform_can('users.view');
  RETURN jsonb_build_object(
    'permissions', jsonb_build_object('billing', billing, 'users', users_view,
      'subscriptions', private.platform_can('subscriptions.view'), 'support', private.platform_can('support.view')),
    'company', jsonb_build_object('id', co.id, 'name', co.name, 'countryCode', co.country_code,
      'baseCurrency', co.base_currency, 'industryCode', co.industry_code,
      'industryName', (SELECT i.name FROM public.industries i WHERE i.code = co.industry_code),
      'isDemo', co.is_demo, 'createdAt', co.created_at, 'archivedAt', co.archived_at,
      'status', CASE WHEN co.archived_at IS NOT NULL THEN 'archived'
                     ELSE coalesce((SELECT x.status FROM public.platform_tenant_controls x WHERE x.company_id = co.id), 'active') END,
      'createdByName', (SELECT p.full_name FROM public.profiles p WHERE p.id = co.created_by)),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'userId', m.user_id, 'name', p.full_name, 'email', CASE WHEN users_view THEN p.email END,
        'role', m.role::text, 'status', m.status::text, 'joinedAt', m.created_at,
        'lastSignInAt', CASE WHEN users_view THEN u.last_sign_in_at END,
        'mfa', CASE WHEN users_view THEN EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = m.user_id AND f.status = 'verified') END)
        ORDER BY m.role::text, p.full_name)
      FROM (SELECT * FROM public.company_members x WHERE x.company_id = co.id ORDER BY x.created_at LIMIT 200) m
      LEFT JOIN public.profiles p ON p.id = m.user_id LEFT JOIN auth.users u ON u.id = m.user_id), '[]'::jsonb),
    'subscription', (SELECT jsonb_build_object('planCode', s.plan_code,
        'planName', (SELECT p.name FROM public.billing_plans p WHERE p.code = s.plan_code),
        'status', s.status, 'interval', s.billing_interval, 'provider', s.provider,
        'trialEndsAt', s.trial_ends_at, 'renewsAt', s.current_period_end, 'cancelAtPeriodEnd', s.cancel_at_period_end,
        'currency', CASE WHEN billing THEN s.currency END, 'amountMinor', CASE WHEN billing THEN s.unit_amount_minor END,
        'activeAddons', (SELECT count(*) FROM billing.company_addons a WHERE a.company_id = co.id AND private.addon_assignment_live(a)),
        'openOffer', (SELECT o.status FROM billing.commercial_offers o WHERE o.company_id = co.id AND o.status IN ('pending', 'accepted')))
      FROM public.company_subscriptions s WHERE s.company_id = co.id),
    'usage', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', u.metric,
        'label', coalesce((SELECT f.label FROM public.billing_features f WHERE f.key = u.metric), u.metric),
        'periodStart', u.period_start, 'quantity', u.quantity) ORDER BY u.period_start DESC, u.metric)
      FROM public.usage_counters u WHERE u.company_id = co.id AND u.period_start >= (date_trunc('month', now()) - interval '2 months')::date), '[]'::jsonb),
    'supportCases', CASE WHEN private.platform_can('support.view') THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'subject', s.subject, 'status', s.status, 'createdAt', s.created_at,
        'openedByName', (SELECT p.full_name FROM public.profiles p WHERE p.id = s.opened_by)) ORDER BY s.created_at DESC)
      FROM (SELECT * FROM public.platform_service_cases x WHERE x.company_id = co.id ORDER BY x.created_at DESC LIMIT 50) s), '[]'::jsonb) END,
    'supportGrants', CASE WHEN private.platform_can('support.view') THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', g.id, 'userName', (SELECT p.full_name FROM public.profiles p WHERE p.id = g.user_id),
        'reason', g.reason, 'createdAt', g.created_at, 'expiresAt', g.expires_at, 'revokedAt', g.revoked_at,
        'active', g.revoked_at IS NULL AND g.expires_at > now()) ORDER BY g.created_at DESC)
      FROM (SELECT * FROM public.platform_support_grants x WHERE x.company_id = co.id ORDER BY x.created_at DESC LIMIT 50) g), '[]'::jsonb) END,
    'activity', coalesce((SELECT jsonb_agg(jsonb_build_object('type', e.event_type, 'fromStatus', e.from_status,
        'toStatus', e.to_status, 'source', e.source, 'at', e.occurred_at) ORDER BY e.occurred_at DESC)
      FROM (SELECT * FROM billing.subscription_events x WHERE x.company_id = co.id ORDER BY x.occurred_at DESC LIMIT 50) e), '[]'::jsonb),
    'audit', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'entityType', a.entity_type,
        'reason', a.reason, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.actor_user_id),
        'at', a.created_at) ORDER BY a.created_at DESC, a.id DESC)
      FROM (SELECT * FROM public.platform_audit x
             WHERE x.entity_id = co.id::text OR x.after_state ->> 'companyId' = co.id::text
                OR x.after_state ->> 'company_id' = co.id::text
             ORDER BY x.created_at DESC, x.id DESC LIMIT 100) a), '[]'::jsonb)
  );
END $$;

REVOKE ALL ON FUNCTION public.platform_overview_insights(), public.platform_customer_directory(text, text, text, text, integer),
  public.platform_customer_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_overview_insights(), public.platform_customer_directory(text, text, text, text, integer),
  public.platform_customer_profile(uuid) TO authenticated;
