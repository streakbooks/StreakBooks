-- Procurement profiles configure supported controls in the shared purchases settings document.
-- Requisition activation is enforced by the database workflow boundary and cannot strand open work.

CREATE OR REPLACE FUNCTION private.purchase_requisitions_enabled(_company uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT (c.document ->> 'requisitions_enabled')::boolean
    FROM public.organisation_config AS c
    WHERE c.company_id = _company AND c.category = 'purchases'
  ), false)
$$;
REVOKE ALL ON FUNCTION private.purchase_requisitions_enabled(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.purchase_requisitions_enabled(uuid) FROM authenticated;

CREATE OR REPLACE FUNCTION private.guard_purchase_requisition_feature_disable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE was_enabled boolean := false; will_enable boolean;
BEGIN
  IF NEW.category <> 'purchases' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text || ':procurement-config', 0));
  IF TG_OP = 'UPDATE' THEN
    was_enabled := coalesce((OLD.document ->> 'requisitions_enabled')::boolean, false);
  END IF;
  IF NEW.document ? 'procurement_profile' AND coalesce(NEW.document ->> 'procurement_profile', '')
     NOT IN ('small_business', 'professional', 'advanced', 'enterprise') THEN
    RAISE EXCEPTION 'Invalid procurement profile';
  END IF;
  IF NEW.document ? 'requisitions_enabled' AND jsonb_typeof(NEW.document -> 'requisitions_enabled') <> 'boolean' THEN
    RAISE EXCEPTION 'Purchase requisitions setting must be a boolean';
  END IF;
  will_enable := coalesce((NEW.document ->> 'requisitions_enabled')::boolean, false);
  IF was_enabled AND NOT will_enable AND EXISTS (
    SELECT 1 FROM public.purchase_requisitions r
    WHERE r.company_id = NEW.company_id AND r.status NOT IN ('cancelled', 'ordered')
  ) THEN
    RAISE EXCEPTION 'Resolve or cancel open requisitions before disabling this feature';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_purchase_requisition_feature_disable() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_purchase_requisition_feature_disable ON public.organisation_config;
CREATE TRIGGER guard_purchase_requisition_feature_disable
BEFORE INSERT OR UPDATE ON public.organisation_config
FOR EACH ROW EXECUTE FUNCTION private.guard_purchase_requisition_feature_disable();

-- Preserve access to active requisitions created before this setting existed.
INSERT INTO public.organisation_config(company_id, category, document)
SELECT r.company_id, 'purchases',
       jsonb_build_object('procurement_profile', 'professional', 'requisitions_enabled', true)
FROM public.purchase_requisitions AS r
WHERE r.status NOT IN ('cancelled', 'ordered')
GROUP BY r.company_id
ON CONFLICT (company_id, category) DO UPDATE
SET document = jsonb_set(public.organisation_config.document, '{requisitions_enabled}', 'true'::jsonb, true),
    version = public.organisation_config.version + 1,
    updated_at = now();

CREATE OR REPLACE FUNCTION public.save_purchase_requisition(_company uuid, _payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text || ':procurement-config', 0));
  IF NOT private.purchase_requisitions_enabled(_company) THEN
    RAISE EXCEPTION 'Purchase requisitions are disabled for this organisation';
  END IF;
  RETURN private.save_purchase_requisition(_company, _payload);
END $$;

CREATE OR REPLACE FUNCTION public.manage_purchase_requisition(_company uuid, _id uuid, _version bigint, _action text, _comment text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(
    _company,
    CASE WHEN _action IN ('approve', 'reject') THEN 'purchases.authorise' ELSE 'purchases.draft' END
  ) THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text || ':procurement-config', 0));
  IF NOT private.purchase_requisitions_enabled(_company) THEN
    RAISE EXCEPTION 'Purchase requisitions are disabled for this organisation';
  END IF;
  RETURN private.manage_purchase_requisition(_company, _id, _version, _action, _comment);
END $$;

CREATE OR REPLACE FUNCTION public.browse_purchase_requisitions(_company uuid, _status text DEFAULT 'all', _search text DEFAULT '', _page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; total bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.view') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT private.purchase_requisitions_enabled(_company) THEN
    RAISE EXCEPTION 'Purchase requisitions are disabled for this organisation';
  END IF;
  IF _page IS NULL OR _page NOT BETWEEN 1 AND 100000 OR _status IS NULL OR _status NOT IN ('all','draft','pending','approved','rejected','cancelled','ordered') OR length(coalesce(_search,'')) > 100 THEN
    RAISE EXCEPTION 'Invalid requisition filter';
  END IF;
  SELECT count(*) INTO total FROM public.purchase_requisitions r
  WHERE r.company_id = _company AND (_status = 'all' OR r.status = _status)
    AND (coalesce(_search,'') = '' OR position(lower(_search) in lower(r.requisition_number || ' ' || r.title)) > 0);
  SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO result FROM (
    SELECT * FROM public.purchase_requisitions r
    WHERE r.company_id = _company AND (_status = 'all' OR r.status = _status)
      AND (coalesce(_search,'') = '' OR position(lower(_search) in lower(r.requisition_number || ' ' || r.title)) > 0)
    ORDER BY r.created_at DESC, r.id DESC OFFSET ((_page - 1) * 25) LIMIT 25
  ) r;
  RETURN jsonb_build_object('rows', result, 'total', total, 'page', _page, 'pageSize', 25);
END $$;

REVOKE ALL ON FUNCTION public.save_purchase_requisition(uuid, jsonb), public.manage_purchase_requisition(uuid, uuid, bigint, text, text), public.browse_purchase_requisitions(uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_purchase_requisition(uuid, jsonb), public.manage_purchase_requisition(uuid, uuid, bigint, text, text), public.browse_purchase_requisitions(uuid, text, text, integer) TO authenticated;
-- The private implementations were previously callable by authenticated users. Remove that bypass;
-- only the policy-enforcing SECURITY DEFINER wrappers may reach them now.
REVOKE ALL ON FUNCTION private.save_purchase_requisition(uuid, jsonb), private.manage_purchase_requisition(uuid, uuid, bigint, text, text) FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
