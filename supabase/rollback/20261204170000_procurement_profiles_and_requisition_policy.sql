DROP TRIGGER IF EXISTS guard_purchase_requisition_feature_disable ON public.organisation_config;
DROP FUNCTION IF EXISTS private.guard_purchase_requisition_feature_disable();
DROP FUNCTION IF EXISTS private.purchase_requisitions_enabled(uuid);

-- Restore the pre-profile public wrappers. Private implementations remain unchanged.
CREATE OR REPLACE FUNCTION public.save_purchase_requisition(_company uuid,_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.save_purchase_requisition(_company,_payload) $$;
CREATE OR REPLACE FUNCTION public.manage_purchase_requisition(_company uuid,_id uuid,_version bigint,_action text,_comment text DEFAULT '')
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.manage_purchase_requisition(_company,_id,_version,_action,_comment) $$;
CREATE OR REPLACE FUNCTION public.browse_purchase_requisitions(_company uuid,_status text DEFAULT 'all',_search text DEFAULT '',_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; total bigint;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.view') THEN RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501'; END IF;
 IF _page IS NULL OR _page NOT BETWEEN 1 AND 100000 OR _status IS NULL OR _status NOT IN ('all','draft','pending','approved','rejected','cancelled','ordered') OR length(coalesce(_search,''))>100 THEN RAISE EXCEPTION 'Invalid requisition filter'; END IF;
 SELECT count(*) INTO total FROM public.purchase_requisitions r WHERE r.company_id=_company AND (_status='all' OR r.status=_status) AND (coalesce(_search,'')='' OR position(lower(_search) in lower(r.requisition_number||' '||r.title))>0);
 SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result FROM (SELECT * FROM public.purchase_requisitions r WHERE r.company_id=_company AND (_status='all' OR r.status=_status) AND (coalesce(_search,'')='' OR position(lower(_search) in lower(r.requisition_number||' '||r.title))>0) ORDER BY r.created_at DESC,r.id DESC OFFSET ((_page-1)*25) LIMIT 25) r;
 RETURN jsonb_build_object('rows',result,'total',total,'page',_page,'pageSize',25);
END $$;
NOTIFY pgrst,'reload schema';
GRANT EXECUTE ON FUNCTION private.save_purchase_requisition(uuid,jsonb),private.manage_purchase_requisition(uuid,uuid,bigint,text,text) TO authenticated;
