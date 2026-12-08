CREATE FUNCTION private.allocate_supplier_payment_atomic(_company uuid,_payment uuid,_expected bigint,_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.supplier_payments; b public.purchase_bills; item record; requested bigint:=0; seen uuid[]:='{}';
BEGIN
 IF auth.uid() IS NULL OR public.has_company_permission(_company,'purchases.payment') IS NOT TRUE THEN
   RAISE EXCEPTION 'Payment permission required' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 100 THEN
   RAISE EXCEPTION 'Allocate to 1–100 bills';
 END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 SELECT * INTO p FROM public.supplier_payments WHERE company_id=_company AND id=_payment FOR UPDATE;
 IF NOT FOUND OR p.status::text IS DISTINCT FROM 'paid' OR p.posted_journal_id IS NULL THEN
   RAISE EXCEPTION 'Posted supplier payment required';
 END IF;
 IF p.unallocated_minor IS DISTINCT FROM _expected THEN
   RAISE EXCEPTION 'Payment balance changed. Reload before allocating.' USING ERRCODE='40001';
 END IF;
 FOR item IN SELECT (v->>'billId')::uuid AS bill_id,(v->>'amountMinor')::bigint AS amount
   FROM jsonb_array_elements(_items) v ORDER BY 1 LOOP
   IF item.bill_id IS NULL OR item.amount IS NULL OR item.amount<=0 OR item.bill_id=ANY(seen) THEN
     RAISE EXCEPTION 'Choose distinct bills with positive allocation amounts';
   END IF;
   seen:=array_append(seen,item.bill_id);
   requested:=requested+item.amount;
   IF requested>p.unallocated_minor THEN RAISE EXCEPTION 'Allocations exceed payment balance'; END IF;
   SELECT * INTO b FROM public.purchase_bills WHERE company_id=_company AND id=item.bill_id FOR UPDATE;
   IF NOT FOUND OR b.contact_id IS DISTINCT FROM p.contact_id OR b.currency_code IS DISTINCT FROM p.currency_code
     OR b.status IS NULL OR b.status::text NOT IN ('authorised','partly_paid') OR b.posted_journal_id IS NULL
     OR (item.amount<=b.total_minor-b.amount_paid_minor-b.amount_credited_minor) IS NOT TRUE THEN
     RAISE EXCEPTION 'Bill must be open, posted, in the same supplier and currency, with sufficient balance';
   END IF;
   INSERT INTO public.supplier_payment_allocations(company_id,payment_id,bill_id,amount_minor)
     VALUES(_company,p.id,b.id,item.amount);
   UPDATE public.purchase_bills SET amount_paid_minor=amount_paid_minor+item.amount,
     status=(CASE WHEN amount_paid_minor+item.amount+amount_credited_minor=total_minor THEN 'paid' ELSE 'partly_paid' END)::public.purchase_doc_status,
     updated_at=clock_timestamp() WHERE company_id=_company AND id=b.id;
 END LOOP;
 UPDATE public.supplier_payments SET unallocated_minor=unallocated_minor-requested,updated_at=clock_timestamp()
   WHERE company_id=_company AND id=p.id;
 PERFORM public.record_audit_event(_company,'supplier_payment.allocate','supplier_payment',p.id,
   jsonb_build_object('allocated_minor',requested,'bill_ids',seen,'remaining_minor',p.unallocated_minor-requested));
 RETURN jsonb_build_object('allocatedMinor',requested,'remainingMinor',p.unallocated_minor-requested);
END $$;
CREATE FUNCTION public.allocate_supplier_payment_atomic(_company uuid,_payment uuid,_expected bigint,_items jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.allocate_supplier_payment_atomic(_company,_payment,_expected,_items)
$$;
REVOKE ALL ON FUNCTION private.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb),public.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb),public.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
