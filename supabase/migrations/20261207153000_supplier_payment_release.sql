-- Preserve the posting engines and remove client access to the unguarded entry points.
ALTER FUNCTION public.record_supplier_payment(jsonb) SET SCHEMA private;
ALTER FUNCTION public.record_supplier_payment_batch(jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.record_supplier_payment(jsonb),private.record_supplier_payment_batch(jsonb),
 public.ops_record_supplier_payment(uuid,uuid,jsonb,date,uuid,text) FROM PUBLIC,anon,authenticated;
ALTER TABLE public.organisation_config ADD CONSTRAINT payment_release_boolean CHECK
 (category<>'purchases' OR NOT(document ? 'payment_release_required') OR jsonb_typeof(document->'payment_release_required')='boolean');
ALTER TABLE public.organisation_config ADD CONSTRAINT payment_review_threshold CHECK (
 category<>'purchases' OR NOT(document ? 'payment_review_minor') OR document->'payment_review_minor'='null'::jsonb
 OR (jsonb_typeof(document->'payment_review_minor')='number' AND (document->>'payment_review_minor') ~ '^[0-9]+$'
 AND (document->>'payment_review_minor')::numeric<=9007199254740991));
CREATE TABLE public.supplier_payment_proposals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 request_key text NOT NULL, is_batch boolean NOT NULL, payload jsonb NOT NULL,
 submitted_by uuid NOT NULL REFERENCES auth.users(id), submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','released','rejected','cancelled')),
 needs_review boolean NOT NULL, approved_by uuid REFERENCES auth.users(id), approved_at timestamptz, approval_note text,
 CHECK(approved_by IS DISTINCT FROM submitted_by AND (approved_by IS NULL OR approved_by IS DISTINCT FROM decided_by)),
 decided_by uuid REFERENCES auth.users(id), decided_at timestamptz, decision_note text, posting_result jsonb,
 UNIQUE(company_id,request_key),CHECK((status='cancelled' AND decided_by=submitted_by) OR decided_by IS DISTINCT FROM submitted_by)
);
CREATE INDEX supplier_proposal_pending ON public.supplier_payment_proposals(company_id,submitted_at,id) WHERE status='pending';
CREATE UNIQUE INDEX supplier_duplicate_pending ON public.supplier_payment_proposals
 (company_id,md5((payload-'idempotency_key'-'batch_key')::text)) WHERE status='pending';
ALTER TABLE public.supplier_payment_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_payment_proposals FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.supplier_payment_proposals TO authenticated;
CREATE POLICY payment_review_read ON public.supplier_payment_proposals FOR SELECT TO authenticated USING
 (public.has_company_permission(company_id,'purchases.payment') AND public.has_company_permission(company_id,'purchases.view'));

CREATE FUNCTION private.submit_supplier_payment(payload jsonb,_batch boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid:=(payload->>'company_id')::uuid; actor uuid:=auth.uid(); k text; required boolean;
 proposal public.supplier_payment_proposals; item jsonb; items jsonb; alloc jsonb; total numeric; amount numeric;
 threshold bigint; base text; gross numeric:=0; foreign_payment boolean:=false; seen uuid[]:='{}';
BEGIN
 IF actor IS NULL OR public.has_company_permission(c,'purchases.payment') IS NOT TRUE THEN RAISE EXCEPTION 'Payment permission required' USING ERRCODE='42501'; END IF;
 k:=nullif(trim(payload->>CASE WHEN _batch THEN 'batch_key' ELSE 'idempotency_key' END),'');
 SELECT (document->>'payment_release_required')::boolean,(document->>'payment_review_minor')::bigint INTO required,threshold FROM public.organisation_config
 WHERE company_id=c AND category='purchases' FOR SHARE;
 IF k IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(c::text||':supplier-payment:'||k,0));
   SELECT * INTO proposal FROM public.supplier_payment_proposals WHERE company_id=c AND request_key=k;
   IF FOUND THEN
     IF proposal.submitted_by<>actor OR proposal.payload<>payload OR proposal.is_batch<>_batch THEN RAISE EXCEPTION 'Payment request key already used'; END IF;
     IF proposal.status IN ('rejected','cancelled') THEN RAISE EXCEPTION 'Closed proposal requires a new payment request'; END IF;
     RETURN coalesce(proposal.posting_result,jsonb_build_object('proposal_id',proposal.id,'pending',true));
   END IF;
 END IF;
 IF required IS NOT TRUE THEN
   IF _batch THEN RETURN private.record_supplier_payment_batch(payload); END IF;
   RETURN private.record_supplier_payment(payload);
 END IF;
 IF k IS NULL OR length(k)>80 OR k ~ ':[0-9]+$' THEN RAISE EXCEPTION 'Supply a unique payment request key of up to 80 characters without a batch suffix'; END IF;
 SELECT upper(base_currency) INTO STRICT base FROM public.companies WHERE id=c;
 IF (payload->>'payment_date')::date IS NULL OR public.sales_is_deposit_account(c,(payload->>'bank_account_id')::uuid) IS NOT TRUE THEN RAISE EXCEPTION 'Valid date and payment account required'; END IF;
 items:=CASE WHEN _batch THEN payload->'payments' ELSE jsonb_build_array(payload) END;
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Select 1–100 payments'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
   IF NOT EXISTS(SELECT FROM public.contacts WHERE company_id=c AND id=(item->>'contact_id')::uuid AND is_active AND kind::text IN ('supplier','both'))
     OR coalesce(item->>'currency_code','') !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Valid supplier and currency required'; END IF;
   IF jsonb_typeof(item->'allocations') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'allocations')>100 THEN RAISE EXCEPTION 'Invalid payment allocations'; END IF;
   total:=0;
   FOR alloc IN SELECT value FROM jsonb_array_elements(item->'allocations') LOOP
     IF (alloc->>'bill_id')::uuid=ANY(seen) THEN RAISE EXCEPTION 'Duplicate bill in proposal'; END IF;
     seen:=array_append(seen,(alloc->>'bill_id')::uuid);
     IF coalesce(alloc->>'amount_minor','') !~ '^[1-9][0-9]*$' OR NOT EXISTS(
      SELECT FROM public.purchase_bills b WHERE b.company_id=c AND b.id=(alloc->>'bill_id')::uuid
       AND b.contact_id=(item->>'contact_id')::uuid AND b.currency_code=item->>'currency_code'
       AND b.status::text IN ('authorised','partly_paid') AND (alloc->>'amount_minor')::bigint<=b.total_minor-b.amount_paid_minor-b.amount_credited_minor
     ) THEN RAISE EXCEPTION 'Invalid supplier bill allocation'; END IF;
     total:=total+(alloc->>'amount_minor')::bigint;
   END LOOP;
   amount:=coalesce((item->>'amount_minor')::bigint,total);
   gross:=gross+amount;
   foreign_payment:=foreign_payment OR item->>'currency_code'<>base;
   IF amount<=0 OR amount<total OR amount>9007199254740991 OR (_batch AND amount<>total) THEN RAISE EXCEPTION 'Invalid proposed payment amount'; END IF;
 END LOOP;
 INSERT INTO public.supplier_payment_proposals(company_id,request_key,is_batch,payload,submitted_by,needs_review)
 VALUES(c,k,_batch,payload,actor,threshold IS NOT NULL AND (foreign_payment OR gross>=threshold)) RETURNING * INTO proposal;
 PERFORM public.record_audit_event(c,'supplier_payment.submit','supplier_payment_proposal',proposal.id,jsonb_build_object('batch',_batch));
 RETURN jsonb_build_object('proposal_id',proposal.id,'pending',true);
END $$;
REVOKE ALL ON FUNCTION private.submit_supplier_payment(jsonb,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.record_supplier_payment(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT private.submit_supplier_payment(payload,false)
$$;
CREATE FUNCTION public.record_supplier_payment_batch(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT private.submit_supplier_payment(payload,true)
$$;
CREATE FUNCTION public.decide_supplier_payment(_company uuid,_proposal uuid,_decision text,_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.supplier_payment_proposals; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.has_company_permission(_company,'purchases.payment') IS NOT TRUE OR
   (_decision<>'cancel' AND public.has_company_permission(_company,'purchases.authorise') IS NOT TRUE) OR public.has_company_permission(_company,'purchases.view') IS NOT TRUE
 THEN RAISE EXCEPTION 'Payment and authorisation permissions required' USING ERRCODE='42501'; END IF;
 IF _decision IS NULL OR _decision NOT IN ('approve','release','reject','cancel') OR length(trim(coalesce(_note,''))) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Decision and review note required'; END IF;
 SELECT * INTO p FROM public.supplier_payment_proposals WHERE company_id=_company AND id=_proposal FOR UPDATE;
 IF NOT FOUND OR p.status<>'pending' THEN RAISE EXCEPTION 'Pending payment proposal not found'; END IF;
 IF _decision='cancel' AND p.submitted_by<>auth.uid() THEN RAISE EXCEPTION 'Only the requester may cancel'; END IF;
 IF _decision<>'cancel' AND p.submitted_by=auth.uid() THEN RAISE EXCEPTION 'Cannot release or reject your own payment' USING ERRCODE='42501'; END IF;
 IF p.approved_by=auth.uid() THEN RAISE EXCEPTION 'Independent payment releaser required'; END IF;
 IF _decision='approve' THEN
   IF NOT p.needs_review OR p.approved_by IS NOT NULL THEN RAISE EXCEPTION 'No review pending'; END IF;
   UPDATE public.supplier_payment_proposals SET approved_by=auth.uid(),approved_at=clock_timestamp(),approval_note=trim(_note) WHERE id=p.id;
   PERFORM public.record_audit_event(_company,'supplier_payment.approve','supplier_payment_proposal',p.id,jsonb_build_object('note',trim(_note)));
   RETURN jsonb_build_object('id',p.id,'decision','approve');
 END IF;
 IF _decision='release' THEN
   IF p.needs_review AND p.approved_by IS NULL THEN RAISE EXCEPTION 'Independent approval required before release'; END IF;
   IF p.is_batch THEN result:=private.record_supplier_payment_batch(p.payload);
   ELSE result:=private.record_supplier_payment(p.payload); END IF;
   IF coalesce((result->>'replayed')::boolean,false) OR EXISTS(SELECT FROM jsonb_array_elements(result->'payments') v WHERE (v->>'replayed')::boolean)
   THEN RAISE EXCEPTION 'Payment key already posted. Reconcile before release'; END IF;
 END IF;
 UPDATE public.supplier_payment_proposals SET status=CASE WHEN _decision='release' THEN 'released' WHEN _decision='cancel' THEN 'cancelled' ELSE 'rejected' END,
   posting_result=result,decided_by=auth.uid(),decided_at=clock_timestamp(),decision_note=trim(_note) WHERE id=p.id;
 PERFORM public.record_audit_event(_company,'supplier_payment.'||_decision,'supplier_payment_proposal',p.id,jsonb_build_object('note',trim(_note),'result',result));
 RETURN jsonb_build_object('id',p.id,'decision',_decision,'result',result);
END $$;
REVOKE ALL ON FUNCTION public.record_supplier_payment(jsonb),public.record_supplier_payment_batch(jsonb),public.decide_supplier_payment(uuid,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(jsonb),public.record_supplier_payment_batch(jsonb),public.decide_supplier_payment(uuid,uuid,text,text) TO authenticated;
CREATE FUNCTION public.payment_review_queue(_company uuid,_page integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.has_company_permission(_company,'purchases.payment') IS NOT TRUE
 OR public.has_company_permission(_company,'purchases.view') IS NOT TRUE THEN RAISE EXCEPTION 'Payment access denied'; END IF;
 IF _page IS NULL OR _page NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'Invalid page'; END IF;
 WITH pending AS NOT MATERIALIZED (SELECT * FROM public.supplier_payment_proposals WHERE company_id=_company AND status='pending'),
 page AS (SELECT * FROM pending ORDER BY submitted_at,id LIMIT 10 OFFSET (_page-1)*10)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM pending),'rows',coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'submittedAt',p.submitted_at,'mine',p.submitted_by=auth.uid(),'reviewedByMe',coalesce(p.approved_by=auth.uid(),false),
 'needsApproval',p.needs_review AND p.approved_by IS NULL,'reviewNote',p.approval_note,
 'date',p.payload->>'payment_date','bank',concat_ws(' · ',a.code,a.name),'memo',p.payload->>'memo',
 'items',(SELECT jsonb_agg(jsonb_build_object('supplier',c.name,'currency',v->>'currency_code','reference',v->>'reference',
 'rate',v->>'fx_rate_to_base','amount',coalesce((v->>'amount_minor')::bigint,(SELECT sum((al->>'amount_minor')::bigint) FROM jsonb_array_elements(v->'allocations') al)),
 'bills',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'number',coalesce(b.bill_number,b.id::text),'amount',(al->>'amount_minor')::bigint))
 FROM jsonb_array_elements(v->'allocations') al LEFT JOIN public.purchase_bills b ON b.company_id=p.company_id AND b.id=(al->>'bill_id')::uuid),'[]'::jsonb)))
 FROM jsonb_array_elements(CASE WHEN p.is_batch THEN p.payload->'payments' ELSE jsonb_build_array(p.payload) END) v
 LEFT JOIN public.contacts c ON c.company_id=p.company_id AND c.id=(v->>'contact_id')::uuid))
 ORDER BY p.submitted_at,p.id),'[]'::jsonb)) INTO result
 FROM page p LEFT JOIN public.accounts a ON a.company_id=p.company_id AND a.id=(p.payload->>'bank_account_id')::uuid;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.payment_review_queue(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.payment_review_queue(uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
