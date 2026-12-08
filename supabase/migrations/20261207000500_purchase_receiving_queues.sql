CREATE FUNCTION private.purchase_queue_requires_inspection(_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND public.has_company_permission(_company,'purchases.view')
    THEN coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config
      WHERE company_id=_company AND category='purchases'),false) ELSE false END
$$;
REVOKE ALL ON FUNCTION private.purchase_queue_requires_inspection(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.purchase_queue_requires_inspection(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.browse_purchase_orders(_company uuid,_search text DEFAULT '',_status text DEFAULT 'all',_page integer DEFAULT 1,_size integer DEFAULT 25) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; pattern text; four_way boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.view') THEN RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501'; END IF;
  IF _page IS NULL OR _size IS NULL OR _page NOT BETWEEN 1 AND 100000 OR _size NOT BETWEEN 1 AND 100 OR length(coalesce(_search,''))>100 OR _status IS NULL OR _status NOT IN ('all','draft','sent','partially_received','billed','cancelled','pending','approved','rejected','late','outstanding','inspection','billable') THEN RAISE EXCEPTION 'Invalid order filters'; END IF;
  four_way := private.purchase_queue_requires_inspection(_company);
  pattern:='%'||replace(replace(replace(trim(coalesce(_search,'')),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
  WITH filtered AS MATERIALIZED(SELECT o.id,o.order_number,o.order_date,o.currency_code,o.status,o.total_minor,o.billed_bill_id,o.version,o.approval_state,o.supplier_reference,o.expected_delivery_date,o.acknowledged_on,jsonb_build_object('name',c.name) contacts,
    balances.*
    FROM public.purchase_orders o JOIN public.contacts c ON c.id=o.contact_id AND c.company_id=o.company_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE l.quantity_received < l.quantity) AS outstanding_lines,
        count(*) FILTER (WHERE four_way AND l.quantity_received > l.quantity_inspected) AS inspection_lines,
        coalesce(sum(greatest(0,least(l.quantity,CASE WHEN four_way THEN l.quantity_accepted
          ELSE l.quantity_received END)-l.quantity_billed)),0) AS billable_quantity
      FROM public.purchase_order_lines l WHERE l.company_id=o.company_id AND l.order_id=o.id
        AND o.status IN ('sent','partially_received')
    ) balances
    WHERE o.company_id=_company AND
    (_status='all' OR o.status::text=_status OR (o.status='draft' AND o.approval_state=_status)
      OR (_status='late' AND o.expected_delivery_date<current_date AND outstanding_lines>0)
      OR (_status='outstanding' AND outstanding_lines>0)
      OR (_status='inspection' AND inspection_lines>0)
      OR (_status='billable' AND billable_quantity>0))
    AND (coalesce(o.order_number,'') ILIKE pattern OR c.name ILIKE pattern OR o.currency_code ILIKE pattern OR coalesce(o.supplier_reference,'') ILIKE pattern)), page AS(SELECT * FROM filtered ORDER BY order_date DESC,id DESC LIMIT _size OFFSET (_page-1)*_size)
  SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY order_date DESC,id DESC) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM filtered),'page',_page,'pageSize',_size,'inspectionEnabled',four_way) INTO result;
  RETURN result;
END $$;
NOTIFY pgrst,'reload schema';
