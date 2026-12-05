UPDATE public.organisation_config
SET document = document - 'four_way_matching', version = version + 1, updated_at = now()
WHERE category = 'purchases' AND document ? 'four_way_matching';

DROP FUNCTION IF EXISTS public.get_purchase_order_activity(uuid,uuid);
CREATE FUNCTION public.get_purchase_order_activity(_company uuid,_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.view') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.purchase_orders WHERE company_id=_company AND id=_order) THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;
  RETURN jsonb_build_object(
    'receipts',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY created_at DESC,id) FROM
      (SELECT id,receipt_date,reference,created_at,created_by,reversed_at,reversed_by,reversal_reason,lines
       FROM public.purchase_order_receipts WHERE company_id=_company AND order_id=_order
       ORDER BY created_at DESC,id LIMIT 200) r),'[]'::jsonb),
    'history',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY created_at DESC,id) FROM
      (SELECT id,action,actor_user_id,details,created_at FROM public.purchase_order_events
       WHERE company_id=_company AND order_id=_order ORDER BY created_at DESC,id LIMIT 200) e),'[]'::jsonb),
    'bills',coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY bill_date DESC,id) FROM
      (SELECT id,bill_number,bill_date,status,total_minor,currency_code FROM public.purchase_bills
       WHERE company_id=_company AND purchase_order_id=_order ORDER BY bill_date DESC,id LIMIT 200) b),'[]'::jsonb),
    'returns',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY created_at DESC,id) FROM
      (SELECT id,return_date,reference,reason,created_at,created_by,reversed_at,reversed_by,reversal_reason,lines
       FROM public.purchase_order_returns WHERE company_id=_company AND order_id=_order
       ORDER BY created_at DESC,id LIMIT 200) t),'[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.get_purchase_order_activity(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_purchase_order_activity(uuid,uuid) TO authenticated;

DROP TRIGGER IF EXISTS guard_four_way_po_bill_line ON public.purchase_bill_lines;
DROP TRIGGER IF EXISTS guard_inspected_receipt_reversal ON public.purchase_order_receipts;
DROP TRIGGER IF EXISTS validate_four_way_setting ON public.organisation_config;
DROP TRIGGER IF EXISTS sync_po_inspection_counts ON public.purchase_order_lines;
DROP FUNCTION IF EXISTS private.guard_four_way_po_bill_line();
DROP FUNCTION IF EXISTS private.guard_inspected_receipt_reversal();
DROP FUNCTION IF EXISTS private.validate_four_way_setting();
DROP FUNCTION IF EXISTS private.sync_po_inspection_counts();
DROP FUNCTION IF EXISTS public.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb);
DROP FUNCTION IF EXISTS private.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb);
DROP FUNCTION IF EXISTS public.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text);
DROP FUNCTION IF EXISTS private.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text);
DROP TABLE IF EXISTS public.purchase_order_receipt_inspections;
ALTER TABLE public.purchase_order_lines
  DROP CONSTRAINT IF EXISTS purchase_order_lines_qty_inspected_bounds,
  DROP CONSTRAINT IF EXISTS purchase_order_lines_qty_accepted_bounds,
  DROP COLUMN IF EXISTS quantity_inspected,
  DROP COLUMN IF EXISTS quantity_accepted;

-- Restore the pre-four-way converter. Keep its cumulative received allocation,
-- source-line identity, rounding, and audit semantics unchanged.
CREATE OR REPLACE FUNCTION private.convert_purchase_order_atomic(_company uuid,_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.purchase_orders; bill uuid; terms integer; r record; line_no integer:=0; inputs jsonb:='[]'; item jsonb; prior_qty numeric; prior_net numeric; prior_tax numeric; q numeric; n bigint; t bigint; discount bigint; rounding bigint; tax_rounding bigint; subtotal bigint:=0; taxes bigint:=0; full_bill boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.draft') THEN RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 SELECT * INTO o FROM public.purchase_orders WHERE company_id=_company AND id=_order FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
 IF o.status::text='billed' AND o.billed_bill_id IS NOT NULL THEN RETURN jsonb_build_object('billId',o.billed_bill_id,'fullyBilled',true,'status','billed'); END IF;
 IF coalesce(to_jsonb(o)->>'approval_state','approved')<>'approved' THEN RAISE EXCEPTION 'Order approval is required before billing'; END IF;
 IF o.status::text NOT IN ('sent','partially_received') THEN RAISE EXCEPTION 'Bill received goods only on sent or partially received purchase orders'; END IF;
 IF EXISTS(SELECT 1 FROM public.purchase_bills b WHERE b.company_id=_company AND b.purchase_order_id=_order AND b.status::text<>'void' AND NOT b.po_allocation_verified) THEN RAISE EXCEPTION 'Historical bill source lines require reconciliation before further conversion'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.contacts WHERE company_id=_company AND id=o.contact_id AND is_active AND kind::text IN ('supplier','both')) THEN RAISE EXCEPTION 'Active supplier required'; END IF;
 SELECT greatest(0,coalesce(payment_terms_days,30)) INTO terms FROM public.contacts WHERE company_id=_company AND id=o.contact_id;
 FOR r IN SELECT * FROM public.purchase_order_lines WHERE company_id=_company AND order_id=_order ORDER BY line_no FOR UPDATE LOOP
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE company_id=_company AND id=r.account_id AND is_active AND is_postable AND archived_at IS NULL) THEN RAISE EXCEPTION 'Order account is inactive'; END IF;
  SELECT coalesce(sum(bl.quantity),0),coalesce(sum(bl.net_minor),0),coalesce(sum(bl.tax_minor),0) INTO prior_qty,prior_net,prior_tax FROM public.purchase_bill_lines bl JOIN public.purchase_bills b ON b.id=bl.bill_id AND b.company_id=bl.company_id WHERE bl.company_id=_company AND bl.purchase_order_line_id=r.id AND b.status::text<>'void';
  q:=least(r.quantity,r.quantity_received)-prior_qty;
  IF q<=0 THEN CONTINUE; END IF;
  n:=trunc(r.net_minor::numeric*(prior_qty+q)/r.quantity)-prior_net;
  t:=round(r.tax_minor::numeric*(prior_qty+q)/r.quantity)-prior_tax;
  discount:=greatest(0,trunc(q*r.unit_price_minor)-n);
  rounding:=n-(trunc(q*r.unit_price_minor)-discount);
  tax_rounding:=t-round(n::numeric*r.tax_rate_bps/10000);
  IF n<0 OR t<0 THEN RAISE EXCEPTION 'Prior bill amounts exceed cumulative order allocation; reconcile source bills'; END IF;
  line_no:=line_no+1;
  inputs:=inputs||jsonb_build_array(jsonb_build_object('source',r.id,'lineNo',line_no,'description',r.description,'account',r.account_id,'quantity',q,'price',r.unit_price_minor,'discount',discount,'rate',r.tax_rate_bps,'net',n,'tax',t,'rounding',rounding,'taxRounding',tax_rounding));
  subtotal:=subtotal+n; taxes:=taxes+t;
 END LOOP;
 IF line_no=0 THEN RAISE EXCEPTION 'Nothing to bill. Receive goods before converting, or all received quantities are already billed.'; END IF;
 IF subtotal+taxes<=0 THEN RAISE EXCEPTION 'No payable amount in the received allocation. Accumulate more received goods before billing; zero-value procurement requires a nonfinancial close.'; END IF;
 INSERT INTO public.purchase_bills(company_id,contact_id,bill_number,bill_date,due_date,payment_terms_days,tax_calculation,currency_code,memo,status,subtotal_minor,tax_minor,total_minor,purchase_order_id,created_by,po_allocation_verified) VALUES(_company,o.contact_id,public.allocate_document_number(_company,'purchase_bill'),o.order_date,o.order_date+terms,terms,'exclusive',o.currency_code,o.memo,'draft',subtotal,taxes,subtotal+taxes,o.id,auth.uid(),true) RETURNING id INTO bill;
 FOR item IN SELECT value FROM jsonb_array_elements(inputs) LOOP
  INSERT INTO public.purchase_bill_lines(company_id,bill_id,line_no,description,account_id,quantity,unit_price_minor,discount_minor,tax_rate_bps,net_minor,tax_minor,purchase_order_line_id,po_rounding_minor,po_tax_rounding_minor) VALUES(_company,bill,(item->>'lineNo')::integer,item->>'description',(item->>'account')::uuid,(item->>'quantity')::numeric,(item->>'price')::bigint,(item->>'discount')::bigint,(item->>'rate')::integer,(item->>'net')::bigint,(item->>'tax')::bigint,(item->>'source')::uuid,(item->>'rounding')::bigint,(item->>'taxRounding')::bigint);
 END LOOP;
 SELECT bool_and(quantity_billed>=quantity) INTO full_bill FROM public.purchase_order_lines WHERE company_id=_company AND order_id=_order;
 PERFORM public.record_audit_event(_company,'purchase_order_converted','purchase_order',_order,jsonb_build_object('bill_id',bill,'mode','received_unbilled','fully_billed',full_bill,'posts',false));
 RETURN jsonb_build_object('billId',bill,'fullyBilled',full_bill,'status',CASE WHEN full_bill THEN 'billed' ELSE 'partially_received' END);
END $$;

NOTIFY pgrst, 'reload schema';
