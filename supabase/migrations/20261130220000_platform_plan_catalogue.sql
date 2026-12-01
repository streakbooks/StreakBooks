-- Plans and pricing workspace: plan catalogue read model, plan creation/editing, and dependency
-- validation when a plan version goes live.
--
--   public.platform_plan_catalogue()           read-only (billing.view): every plan with its
--                                              catalogue settings, versions and their prices,
--                                              price inputs, subscriber counts, sale countries
--                                              and plan audit history.
--   public.platform_upsert_plan(payload, why)  billing.manage. Creates a price-book plan (hidden
--                                              until published) with its USD base price inputs,
--                                              a first draft version with BASE prices and, when
--                                              asked, the features of an existing plan's live
--                                              version; or edits a plan's catalogue settings
--                                              (name, description, audience, order, visibility,
--                                              sale availability, trial). Edits also carry the
--                                              customer-facing text into open draft versions so
--                                              the next publish shows it. Published versions are
--                                              never modified.
--   private.platform_price_action              unchanged except that publish and rollback now
--                                              refuse (23514) a version whose features break a
--                                              dependency (private.plan_dependency_issues over
--                                              every feature), so an invalid plan can never go
--                                              live. Patched in place from its current definition.
--
-- The entitlement evaluator, checkout, price-book generation and four-eyes publishing are
-- unchanged. No existing data is modified.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.platform_upsert_plan(jsonb, text);
--   DROP FUNCTION IF EXISTS public.platform_plan_catalogue();
--   Re-apply private.platform_price_action from 20261105173804_billing_pricing_engine.sql
--   (removes only the dependency check added here).

CREATE FUNCTION public.platform_plan_catalogue() RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.require_platform('billing.view');
  RETURN jsonb_build_object(
    'canManage', private.platform_can('billing.manage'),
    'isOwner', public.platform_role() = 'platform_owner',
    'me', auth.uid(),
    'plans', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'code', bp.code,
        'name', bp.name,
        'audience', bp.audience,
        'summary', bp.summary,
        'isPublic', bp.is_public,
        'isActive', bp.is_active,
        'sortOrder', bp.sort_order,
        'rank', bp.plan_rank,
        'trialEnabled', bp.trial_enabled,
        'trialDays', bp.trial_days,
        'pricingSource', bp.pricing_source,
        'updatedAt', bp.updated_at,
        'subscribers', coalesce((
          SELECT jsonb_object_agg(x.status, x.n) FROM (
            SELECT s.status, count(*) AS n FROM public.company_subscriptions s
              JOIN public.companies c ON c.id = s.company_id
             WHERE s.plan_code = bp.code AND NOT c.is_demo GROUP BY s.status) x), '{}'::jsonb),
        'versions', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', v.id,
            'versionNo', v.version_no,
            'status', v.status,
            'visibility', v.visibility,
            'name', v.name,
            'summary', v.summary,
            'reason', v.reason,
            'priceBook', v.price_book,
            'createdBy', v.created_by,
            'createdByName', (SELECT p.full_name FROM public.profiles p WHERE p.id = v.created_by),
            'createdAt', v.created_at,
            'publishedAt', v.published_at,
            'subscribers', (SELECT count(*) FROM public.company_subscriptions s
                              JOIN public.companies c ON c.id = s.company_id
                             WHERE s.price_version_id = v.id AND NOT c.is_demo),
            'prices', coalesce((
              SELECT jsonb_agg(jsonb_build_object(
                'country', pp.country_code, 'currency', pp.currency, 'interval', pp.billing_interval,
                'amountMinor', pp.amount_minor, 'strategy', pp.strategy, 'needsReview', pp.needs_review)
                ORDER BY pp.country_code NULLS FIRST, pp.billing_interval)
                FROM public.plan_prices pp WHERE pp.version_id = v.id AND pp.archived_at IS NULL), '[]'::jsonb)
          ) ORDER BY v.version_no DESC)
          FROM public.plan_versions v WHERE v.plan_code = bp.code), '[]'::jsonb),
        'priceInputs', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'interval', i.billing_interval, 'country', i.country_code, 'currency', i.currency,
            'amountMinor', i.amount_minor, 'updatedAt', i.updated_at)
            ORDER BY i.country_code NULLS FIRST, i.billing_interval)
            FROM billing.price_inputs i WHERE i.plan_code = bp.code), '[]'::jsonb)
      ) ORDER BY bp.sort_order, bp.plan_rank, bp.code)
      FROM public.billing_plans bp
    ), '[]'::jsonb),
    'countries', coalesce((
      SELECT jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'currency', c.default_currency)
        ORDER BY c.name)
        FROM billing.countries c WHERE c.billing_enabled), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'action', a.action, 'entityType', a.entity_type, 'entityId', a.entity_id,
        'reason', a.reason, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.actor_user_id),
        'before', a.before_state, 'after', a.after_state, 'at', a.created_at,
        'planCode', CASE
          WHEN a.entity_type = 'billing_plan' THEN a.entity_id
          WHEN a.entity_type = 'price_input' THEN split_part(a.entity_id, ':', 1)
          ELSE (SELECT v.plan_code FROM public.plan_versions v WHERE v.id::text = a.entity_id) END)
        ORDER BY a.created_at DESC, a.id DESC)
      FROM (SELECT * FROM public.platform_audit
             WHERE entity_type IN ('billing_plan', 'plan_version', 'price_input')
             ORDER BY created_at DESC, id DESC LIMIT 400) a
    ), '[]'::jsonb)
  );
END
$$;

CREATE FUNCTION public.platform_upsert_plan(_payload jsonb, _reason text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  staff_role text := public.platform_role();
  v_code text := lower(btrim(coalesce(_payload ->> 'code', '')));
  plan_name text := btrim(coalesce(_payload ->> 'name', ''));
  plan_summary text := btrim(coalesce(_payload ->> 'summary', ''));
  plan_audience text := btrim(coalesce(_payload ->> 'audience', ''));
  v_rank integer;
  v_order integer;
  trial_on boolean;
  trial_len integer;
  monthly bigint;
  yearly bigint;
  template text := nullif(btrim(coalesce(_payload ->> 'templatePlan', '')), '');
  template_version uuid;
  before_row public.billing_plans%ROWTYPE;
  after_row public.billing_plans%ROWTYPE;
  vid uuid;
  status_text text;
  why text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM private.require_platform('billing.manage');
  IF char_length(why) < 3 OR char_length(why) > 1000 THEN
    RAISE EXCEPTION 'Record a reason (3 to 1000 characters)' USING ERRCODE = '22023';
  END IF;
  PERFORM private.platform_rate_limit();
  PERFORM pg_advisory_xact_lock(47329212);
  IF v_code !~ '^[a-z][a-z0-9_]{1,39}$' THEN
    RAISE EXCEPTION 'Plan code must be 2-40 lowercase letters, digits or underscores' USING ERRCODE = '22023';
  END IF;
  IF char_length(plan_name) NOT BETWEEN 1 AND 80 OR char_length(plan_summary) > 500 OR char_length(plan_audience) > 120 THEN
    RAISE EXCEPTION 'Name is required (80 characters); summary up to 500 and audience up to 120 characters' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_rank := coalesce((_payload ->> 'rank')::integer, 0);
    v_order := coalesce((_payload ->> 'sortOrder')::integer, 100);
    trial_on := coalesce((_payload ->> 'trialEnabled')::boolean, false);
    trial_len := coalesce((_payload ->> 'trialDays')::integer, 30);
    monthly := (_payload ->> 'monthlyUsdMinor')::bigint;
    yearly := (_payload ->> 'yearlyUsdMinor')::bigint;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Rank, order, trial and prices must be whole numbers' USING ERRCODE = '22023';
  END;
  IF v_rank NOT BETWEEN 0 AND 1000 OR v_order NOT BETWEEN 0 AND 10000 OR trial_len NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'Rank 0-1000, order 0-10000 and trial 1-365 days' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO before_row FROM public.billing_plans WHERE billing_plans.code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    -- Create a price-book plan: hidden and not purchasable until a version is published.
    IF monthly IS NULL OR monthly NOT BETWEEN 1 AND 2147483647
       OR (yearly IS NOT NULL AND yearly NOT BETWEEN 1 AND 2147483647) THEN
      RAISE EXCEPTION 'Enter a positive monthly USD base price (and optionally a yearly one) in cents' USING ERRCODE = '22023';
    END IF;
    IF template IS NOT NULL THEN
      SELECT v.id INTO template_version FROM public.plan_versions v
       WHERE v.plan_code = template AND v.status = 'published' ORDER BY v.version_no DESC LIMIT 1;
      IF template_version IS NULL THEN
        RAISE EXCEPTION 'The plan to copy features from has no published version' USING ERRCODE = '22023';
      END IF;
    END IF;
    INSERT INTO public.billing_plans (code, name, audience, summary, monthly_gbp, monthly_usd, monthly_inr,
      users_included, sort_order, is_public, is_active, plan_rank, trial_enabled, trial_days, pricing_source)
    VALUES (v_code, plan_name, plan_audience, plan_summary, 0, least(monthly, 2147483647)::integer, 0, 1, v_order,
      false, true, v_rank, trial_on, trial_len, 'price_book')
    RETURNING * INTO after_row;
    INSERT INTO billing.price_inputs (plan_code, billing_interval, country_code, currency, amount_minor, updated_by)
    VALUES (v_code, 'month', NULL, 'USD', monthly, auth.uid());
    IF yearly IS NOT NULL THEN
      INSERT INTO billing.price_inputs (plan_code, billing_interval, country_code, currency, amount_minor, updated_by)
      VALUES (v_code, 'year', NULL, 'USD', yearly, auth.uid());
    END IF;
    status_text := CASE WHEN staff_role = 'platform_finance'
      AND coalesce((SELECT require_owner_approval FROM public.billing_settings WHERE id), true)
      THEN 'review' ELSE 'draft' END;
    INSERT INTO public.plan_versions (plan_code, version_no, status, name, audience, summary, sort_order,
      visibility, created_by, reason, price_book)
    VALUES (v_code, 1, status_text, plan_name, plan_audience, plan_summary, v_order, 'draft', auth.uid(), why, true)
    RETURNING id INTO vid;
    INSERT INTO public.plan_prices (version_id, currency, billing_interval, amount_minor, needs_review, strategy)
    SELECT vid, 'USD', i.billing_interval, i.amount_minor, false, 'BASE'
      FROM billing.price_inputs i WHERE i.plan_code = v_code AND i.country_code IS NULL;
    IF template_version IS NOT NULL THEN
      INSERT INTO public.plan_version_limits (version_id, feature_key, enabled, limit_value)
      SELECT vid, l.feature_key, l.enabled, l.limit_value FROM public.plan_version_limits l WHERE l.version_id = template_version;
    END IF;
    PERFORM private.platform_log('plan.created', 'billing_plan', v_code, NULL,
      to_jsonb(after_row) || jsonb_build_object('versionId', vid, 'monthlyUsdMinor', monthly,
        'yearlyUsdMinor', yearly, 'templatePlan', template), why);
    RETURN jsonb_build_object('code', v_code, 'created', true, 'versionId', vid, 'status', status_text);
  END IF;

  IF before_row.pricing_source <> 'price_book' THEN
    RAISE EXCEPTION 'Legacy plans are not edited here' USING ERRCODE = '55000';
  END IF;
  IF monthly IS NOT NULL OR yearly IS NOT NULL OR template IS NOT NULL THEN
    RAISE EXCEPTION 'Change prices and features through a new plan version' USING ERRCODE = '22023';
  END IF;
  IF coalesce((_payload ->> 'isPublic')::boolean, before_row.is_public)
     AND NOT EXISTS (SELECT 1 FROM public.plan_versions v WHERE v.plan_code = v_code AND v.status = 'published') THEN
    RAISE EXCEPTION 'Publish a version before showing the plan publicly' USING ERRCODE = '55000';
  END IF;
  UPDATE public.billing_plans SET
    name = plan_name,
    summary = plan_summary,
    audience = plan_audience,
    plan_rank = v_rank,
    sort_order = v_order,
    is_public = coalesce((_payload ->> 'isPublic')::boolean, before_row.is_public),
    is_active = coalesce((_payload ->> 'isActive')::boolean, before_row.is_active),
    trial_enabled = trial_on,
    trial_days = trial_len,
    updated_at = now()
   WHERE billing_plans.code = v_code
  RETURNING * INTO after_row;
  -- Customer-facing text travels with versions; open drafts carry it to the next publish.
  UPDATE public.plan_versions v SET name = plan_name, summary = plan_summary, audience = plan_audience,
         sort_order = v_order
   WHERE v.plan_code = v_code AND v.status IN ('draft', 'review');
  PERFORM private.platform_log('plan.updated', 'billing_plan', v_code, to_jsonb(before_row), to_jsonb(after_row), why);
  RETURN jsonb_build_object('code', v_code, 'created', false);
END
$$;

-- Publish/rollback: refuse a version whose features break a dependency.
DO $patch$
DECLARE
  d text := pg_get_functiondef('private.platform_price_action(text,jsonb,text)'::regprocedure);
  marker text := 'IF NOT EXISTS(SELECT 1 FROM public.plan_prices WHERE version_id=target.id) THEN RAISE EXCEPTION ''A price version must contain prices''; END IF;';
  patched text;
BEGIN
  IF position(marker IN d) = 0 THEN
    RAISE EXCEPTION 'platform_price_action has changed; the publish dependency check was not applied';
  END IF;
  IF position('plan_dependency_issues' IN d) > 0 THEN
    RETURN; -- already patched (idempotent replay)
  END IF;
  patched := replace(d, marker, marker || '
 IF jsonb_array_length(private.plan_dependency_issues(target.id, ARRAY(SELECT f.key FROM public.billing_features f))) > 0 THEN
   RAISE EXCEPTION ''This version cannot go live: %'', (SELECT string_agg(i.value->>''message'', ''; '')
     FROM jsonb_array_elements(private.plan_dependency_issues(target.id, ARRAY(SELECT f.key FROM public.billing_features f))) i)
     USING ERRCODE = ''23514'';
 END IF;');
  EXECUTE patched;
END
$patch$;

REVOKE ALL ON FUNCTION public.platform_plan_catalogue() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_upsert_plan(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_plan_catalogue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_upsert_plan(jsonb, text) TO authenticated;
