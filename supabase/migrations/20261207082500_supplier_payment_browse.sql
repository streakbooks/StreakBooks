CREATE INDEX supplier_payments_browse_idx ON public.supplier_payments(company_id,payment_date DESC,id DESC);
CREATE FUNCTION public.browse_supplier_payments(_company uuid,_search text,_queue text,_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE term text:=lower(trim(coalesce(_search,''))); result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.has_company_permission(_company,'purchases.view') IS NOT TRUE THEN
  RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
 END IF;
 IF _queue IS NULL OR _queue NOT IN ('all','unallocated','paid','void','draft') OR length(term)>100
   OR _page IS NULL OR _page NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'Invalid payment filters'; END IF;
 WITH matches AS NOT MATERIALIZED (
  SELECT p.id,p.payment_date,p.currency_code,p.amount_minor,p.unallocated_minor,p.status,p.reference,
    jsonb_build_object('name',c.name) AS contacts
  FROM public.supplier_payments p LEFT JOIN public.contacts c ON c.company_id=p.company_id AND c.id=p.contact_id
  WHERE p.company_id=_company AND (_queue='all' OR p.status::text=_queue OR
    (_queue='unallocated' AND p.status::text='paid' AND p.unallocated_minor>0))
    AND (term='' OR strpos(lower(concat_ws(' ',c.name,p.reference,p.currency_code,p.status::text,to_char(p.payment_date,'YYYY-MM-DD'))),term)>0)
 ), page AS (SELECT * FROM matches ORDER BY payment_date DESC,id DESC LIMIT 25 OFFSET (_page-1)*25)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM matches),'rows',
   coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY payment_date DESC,id DESC) FROM page),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.browse_supplier_payments(uuid,text,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.browse_supplier_payments(uuid,text,text,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
