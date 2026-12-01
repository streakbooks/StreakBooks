-- Platform subscription console: read-only list and per-customer history.
--
-- Adds two read-only SECURITY DEFINER functions for Platform Admin:
--   public.platform_subscription_list(...)     filtered, sorted, paginated subscriptions
--   public.platform_subscription_history(uuid) lifecycle events, usage, feature and active
--                                              plan catalogues and (with
--                                              billing.view) payments, invoices,
--                                              refunds and provider events
--
-- Neither function writes data, changes permissions, RLS or any existing function.
-- Both require platform permission through private.require_platform, which also
-- enforces MFA (aal2) and a live session. Demo companies are excluded from the
-- list, matching platform_list('subscriptions').
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.platform_subscription_history(uuid);
--   DROP FUNCTION IF EXISTS public.platform_subscription_list(text, text, text, text, text, text, integer);

CREATE FUNCTION public.platform_subscription_list(
  _search text DEFAULT '',
  _status text DEFAULT NULL,
  _plan text DEFAULT NULL,
  _provider text DEFAULT NULL,
  _sort text DEFAULT 'renewal',
  _dir text DEFAULT 'asc',
  _page integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  term text := lower(btrim(coalesce(_search, '')));
  page_size constant integer := 25;
  result jsonb;
BEGIN
  PERFORM private.require_platform('subscriptions.view');
  IF length(term) > 160 OR _page IS NULL OR _page < 0 OR _page > 100000 THEN
    RAISE EXCEPTION 'Invalid list options' USING ERRCODE = '22023';
  END IF;
  IF _sort NOT IN ('company', 'plan', 'status', 'renewal', 'started', 'updated', 'value')
     OR _dir NOT IN ('asc', 'desc') THEN
    RAISE EXCEPTION 'Invalid sort' USING ERRCODE = '22023';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN
     ('trialing', 'active', 'past_due', 'cancelled', 'expired', 'complimentary', 'paused') THEN
    RAISE EXCEPTION 'Invalid status filter' USING ERRCODE = '22023';
  END IF;
  IF _provider IS NOT NULL AND _provider NOT IN ('none', 'stripe', 'razorpay') THEN
    RAISE EXCEPTION 'Invalid provider filter' USING ERRCODE = '22023';
  END IF;

  WITH base AS (
    SELECT
      s.company_id,
      c.name AS company_name,
      coalesce(s.country_code::text, c.country_code::text) AS country_code,
      s.plan_code,
      p.name AS plan_name,
      s.status,
      s.provider,
      s.provider_subscription_id,
      s.billing_interval,
      s.currency::text AS currency,
      s.unit_amount_minor,
      s.started_at,
      s.trial_ends_at,
      s.current_period_end,
      s.cancel_at_period_end,
      s.paused_at,
      s.scheduled_plan_code,
      s.scheduled_at,
      s.updated_at,
      CASE WHEN s.status = 'trialing' THEN s.trial_ends_at ELSE s.current_period_end END AS renews_at,
      EXISTS (
        SELECT 1 FROM billing.subscription_access_grants g
         WHERE g.company_id = s.company_id AND g.status = 'active'
      ) AS complimentary_grant,
      lp.paid_at AS last_payment_at,
      lp.status AS last_payment_status
    FROM public.company_subscriptions s
    JOIN public.companies c ON c.id = s.company_id
    LEFT JOIN public.billing_plans p ON p.code = s.plan_code
    LEFT JOIN LATERAL (
      SELECT bp.paid_at, bp.status
        FROM billing.payments bp
       WHERE bp.company_id = s.company_id
       ORDER BY bp.paid_at DESC
       LIMIT 1
    ) lp ON true
    WHERE NOT c.is_demo
  ),
  searched AS (
    SELECT * FROM base b
     WHERE term = ''
        OR position(term IN lower(b.company_name)) > 0
        OR position(term IN lower(b.plan_code)) > 0
        OR position(term IN lower(coalesce(b.provider_subscription_id, ''))) > 0
        OR b.company_id::text = term
  ),
  filtered AS (
    SELECT * FROM searched f
     WHERE (_status IS NULL OR f.status = _status)
       AND (_plan IS NULL OR f.plan_code = _plan)
       AND (_provider IS NULL OR f.provider = _provider)
  ),
  ordered AS (
    SELECT f.*, row_number() OVER (
      ORDER BY
        CASE WHEN _dir = 'asc' THEN
          CASE _sort
            WHEN 'company' THEN lower(f.company_name)
            WHEN 'plan' THEN f.plan_code
            WHEN 'status' THEN f.status
          END
        END ASC NULLS LAST,
        CASE WHEN _dir = 'desc' THEN
          CASE _sort
            WHEN 'company' THEN lower(f.company_name)
            WHEN 'plan' THEN f.plan_code
            WHEN 'status' THEN f.status
          END
        END DESC NULLS LAST,
        CASE WHEN _dir = 'asc' THEN
          CASE _sort
            WHEN 'renewal' THEN f.renews_at
            WHEN 'started' THEN f.started_at
            WHEN 'updated' THEN f.updated_at
          END
        END ASC NULLS LAST,
        CASE WHEN _dir = 'desc' THEN
          CASE _sort
            WHEN 'renewal' THEN f.renews_at
            WHEN 'started' THEN f.started_at
            WHEN 'updated' THEN f.updated_at
          END
        END DESC NULLS LAST,
        CASE WHEN _dir = 'asc' AND _sort = 'value' THEN f.unit_amount_minor END ASC NULLS LAST,
        CASE WHEN _dir = 'desc' AND _sort = 'value' THEN f.unit_amount_minor END DESC NULLS LAST,
        f.company_id
    ) AS position
    FROM filtered f
  )
  SELECT jsonb_build_object(
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'companyId', o.company_id,
        'companyName', o.company_name,
        'countryCode', o.country_code,
        'planCode', o.plan_code,
        'planName', o.plan_name,
        'status', o.status,
        'provider', o.provider,
        'providerSubscriptionId', o.provider_subscription_id,
        'billingInterval', o.billing_interval,
        'currency', o.currency,
        'unitAmountMinor', o.unit_amount_minor,
        'startedAt', o.started_at,
        'trialEndsAt', o.trial_ends_at,
        'currentPeriodEnd', o.current_period_end,
        'renewsAt', o.renews_at,
        'cancelAtPeriodEnd', o.cancel_at_period_end,
        'pausedAt', o.paused_at,
        'scheduledPlanCode', o.scheduled_plan_code,
        'scheduledAt', o.scheduled_at,
        'complimentaryGrant', o.complimentary_grant,
        'lastPaymentAt', o.last_payment_at,
        'lastPaymentStatus', o.last_payment_status,
        'updatedAt', o.updated_at
      ) ORDER BY o.position)
      FROM ordered o
      WHERE o.position > _page * page_size AND o.position <= (_page + 1) * page_size
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'pageSize', page_size,
    'statusCounts', coalesce((
      SELECT jsonb_object_agg(x.status, x.n)
        FROM (SELECT status, count(*) AS n FROM searched GROUP BY status) x
    ), '{}'::jsonb),
    'plans', coalesce((
      SELECT jsonb_agg(jsonb_build_object('code', bp.code, 'name', bp.name) ORDER BY bp.sort_order, bp.code)
        FROM public.billing_plans bp
       WHERE EXISTS (SELECT 1 FROM base b WHERE b.plan_code = bp.code)
    ), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION public.platform_subscription_history(_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  billing_visible boolean;
BEGIN
  PERFORM private.require_platform('subscriptions.view');
  IF _company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies WHERE id = _company_id) THEN
    RAISE EXCEPTION 'Unknown company' USING ERRCODE = 'P0002';
  END IF;
  billing_visible := private.platform_can('billing.view');

  RETURN jsonb_build_object(
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id,
        'eventType', e.event_type,
        'fromStatus', e.from_status,
        'toStatus', e.to_status,
        'fromPlan', e.from_plan,
        'toPlan', e.to_plan,
        'source', e.source,
        'reason', e.details ->> 'reason',
        'effectiveAt', e.effective_at,
        'occurredAt', e.occurred_at
      ) ORDER BY e.occurred_at DESC, e.id DESC)
      FROM (
        SELECT * FROM billing.subscription_events
         WHERE company_id = _company_id
         ORDER BY occurred_at DESC, id DESC
         LIMIT 100
      ) e
    ), '[]'::jsonb),
    'usage', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'metric', u.metric,
        'periodStart', u.period_start,
        'quantity', u.quantity
      ) ORDER BY u.period_start DESC, u.metric)
      FROM (
        SELECT * FROM public.usage_counters
         WHERE company_id = _company_id
         ORDER BY period_start DESC, metric
         LIMIT 48
      ) u
    ), '[]'::jsonb),
    'features', coalesce((
      SELECT jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label) ORDER BY f.label)
        FROM public.billing_features f
    ), '[]'::jsonb),
    'activePlans', coalesce((
      SELECT jsonb_agg(jsonb_build_object('code', bp.code, 'name', bp.name, 'pricingSource', bp.pricing_source)
        ORDER BY bp.sort_order, bp.code)
        FROM public.billing_plans bp
       WHERE bp.is_active
    ), '[]'::jsonb),
    'billingVisible', billing_visible,
    'payments', CASE WHEN billing_visible THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'provider', p.provider,
        'mode', p.mode,
        'providerPaymentId', p.provider_payment_id,
        'currency', p.currency::text,
        'amountMinor', p.amount_minor,
        'refundedMinor', p.refunded_minor,
        'status', p.status,
        'method', p.method,
        'planCode', p.plan_code,
        'periodStart', p.period_start,
        'periodEnd', p.period_end,
        'invoiceIssueError', p.invoice_issue_error,
        'paidAt', p.paid_at
      ) ORDER BY p.paid_at DESC)
      FROM (
        SELECT * FROM billing.payments WHERE company_id = _company_id ORDER BY paid_at DESC LIMIT 50
      ) p
    ), '[]'::jsonb) END,
    'invoices', CASE WHEN billing_visible THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'invoiceNumber', i.invoice_number,
        'status', i.status,
        'currency', i.currency::text,
        'subtotalMinor', i.subtotal_minor,
        'taxMinor', i.tax_minor,
        'totalMinor', i.total_minor,
        'creditedMinor', i.credited_minor,
        'planCode', i.plan_code,
        'periodStart', i.period_start,
        'periodEnd', i.period_end,
        'issuedAt', i.issued_at
      ) ORDER BY i.issued_at DESC)
      FROM (
        SELECT * FROM billing.invoices WHERE company_id = _company_id ORDER BY issued_at DESC LIMIT 50
      ) i
    ), '[]'::jsonb) END,
    'refunds', CASE WHEN billing_visible THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'amountMinor', r.amount_minor,
        'currency', r.currency::text,
        'status', r.status,
        'reason', r.reason,
        'createdAt', r.created_at,
        'completedAt', r.completed_at
      ) ORDER BY r.created_at DESC)
      FROM (
        SELECT rf.* FROM billing.refunds rf
          JOIN billing.payments p ON p.id = rf.payment_id
         WHERE p.company_id = _company_id
         ORDER BY rf.created_at DESC
         LIMIT 50
      ) r
    ), '[]'::jsonb) END,
    'providerEvents', CASE WHEN billing_visible THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id,
        'provider', b.provider,
        'eventType', b.event_type,
        'createdAt', b.created_at
      ) ORDER BY b.created_at DESC)
      FROM (
        SELECT * FROM public.billing_events WHERE company_id = _company_id
         ORDER BY created_at DESC LIMIT 50
      ) b
    ), '[]'::jsonb) END
  );
END
$$;

REVOKE ALL ON FUNCTION public.platform_subscription_list(text, text, text, text, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_subscription_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_subscription_list(text, text, text, text, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_subscription_history(uuid) TO authenticated;
