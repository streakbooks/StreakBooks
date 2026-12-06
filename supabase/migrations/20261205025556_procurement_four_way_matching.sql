-- Four-way procurement matching adds an immutable quality-inspection stage to
-- order, receipt and bill controls. Inspection is operational and never posts GL.

ALTER TABLE public.purchase_order_lines
  ADD COLUMN quantity_inspected numeric(18,6) NOT NULL DEFAULT 0,
  ADD COLUMN quantity_accepted numeric(18,6) NOT NULL DEFAULT 0;

-- Existing received goods predate quality inspection. Preserve the existing
-- billable state when the capability is first introduced.
UPDATE public.purchase_order_lines
SET quantity_inspected = quantity_received,
    quantity_accepted = quantity_received;

ALTER TABLE public.purchase_order_lines
  ADD CONSTRAINT purchase_order_lines_qty_inspected_bounds
    CHECK (quantity_inspected >= 0 AND quantity_inspected <= quantity_received),
  ADD CONSTRAINT purchase_order_lines_qty_accepted_bounds
    CHECK (quantity_accepted >= 0 AND quantity_accepted <= quantity_inspected);

CREATE TABLE public.purchase_order_receipt_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES public.purchase_order_receipts(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversed_by uuid REFERENCES auth.users(id),
  reversal_reason text,
  reverse_request_id uuid,
  UNIQUE (company_id, request_id),
  UNIQUE (company_id, reverse_request_id),
  FOREIGN KEY (company_id, order_id) REFERENCES public.purchase_orders(company_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX purchase_order_receipt_inspections_active_receipt
  ON public.purchase_order_receipt_inspections(company_id, receipt_id) WHERE reversed_at IS NULL;
CREATE INDEX purchase_order_receipt_inspections_order
  ON public.purchase_order_receipt_inspections(company_id, order_id, created_at DESC);
ALTER TABLE public.purchase_order_receipt_inspections ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_order_receipt_inspections_read ON public.purchase_order_receipt_inspections
  FOR SELECT TO authenticated USING (public.has_company_permission(company_id, 'purchases.view'));
REVOKE ALL ON public.purchase_order_receipt_inspections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_order_receipt_inspections TO authenticated;

CREATE OR REPLACE FUNCTION private.sync_po_inspection_counts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.quantity_received < OLD.quantity_received
     AND EXISTS (SELECT 1 FROM public.purchase_order_receipts r
       JOIN public.purchase_order_receipt_inspections i
         ON i.company_id=r.company_id AND i.receipt_id=r.id
       WHERE r.company_id=OLD.company_id AND r.order_id=OLD.order_id
         AND r.reversed_at IS NULL AND i.reversed_at IS NULL
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.lines) line
           WHERE (line->>'line_id')::uuid=OLD.id)) THEN
    RAISE EXCEPTION 'Reverse quality inspection before reversing this receipt';
  END IF;
  IF NEW.quantity_received IS DISTINCT FROM OLD.quantity_received
     AND NOT coalesce((SELECT (document->>'four_way_matching')::boolean
       FROM public.organisation_config WHERE company_id=NEW.company_id AND category='purchases'), false) THEN
    NEW.quantity_inspected := NEW.quantity_received;
    NEW.quantity_accepted := NEW.quantity_received;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.sync_po_inspection_counts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_po_inspection_counts BEFORE UPDATE OF quantity_received
  ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION private.sync_po_inspection_counts();

CREATE OR REPLACE FUNCTION private.validate_four_way_setting()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.category <> 'purchases' THEN RETURN NEW; END IF;
  IF NEW.document ? 'four_way_matching' AND jsonb_typeof(NEW.document->'four_way_matching') <> 'boolean' THEN
    RAISE EXCEPTION 'Four-way matching setting must be a boolean';
  END IF;
  IF coalesce((NEW.document->>'four_way_matching')::boolean, false)
     AND NOT coalesce((NEW.document->>'three_way_matching')::boolean, false) THEN
    RAISE EXCEPTION 'Four-way matching requires three-way matching';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.validate_four_way_setting() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER validate_four_way_setting BEFORE INSERT OR UPDATE ON public.organisation_config
  FOR EACH ROW EXECUTE FUNCTION private.validate_four_way_setting();

CREATE OR REPLACE FUNCTION private.guard_inspected_receipt_reversal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.purchase_order_receipt_inspections
       WHERE company_id=OLD.company_id AND receipt_id=OLD.id AND reversed_at IS NULL) THEN
    RAISE EXCEPTION 'Reverse quality inspection before reversing this receipt';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_inspected_receipt_reversal() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_inspected_receipt_reversal BEFORE UPDATE OF reversed_at ON public.purchase_order_receipts
  FOR EACH ROW EXECUTE FUNCTION private.guard_inspected_receipt_reversal();

CREATE OR REPLACE FUNCTION private.inspect_purchase_order_receipt(
  _company uuid, _order uuid, _receipt uuid, _request uuid, _lines jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.purchase_orders;
  r public.purchase_order_receipts;
  prior public.purchase_order_receipt_inspections;
  item jsonb;
  receipt_line jsonb;
  line_id uuid;
  accepted numeric;
  rejected numeric;
  received numeric;
  fingerprint text;
  saved public.purchase_order_receipt_inspections;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.authorise') THEN
    RAISE EXCEPTION 'Purchase authorisation denied' USING ERRCODE='42501';
  END IF;
  IF _request IS NULL OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid receipt inspection';
  END IF;
  IF NOT coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config
      WHERE company_id=_company AND category='purchases'), false) THEN
    RAISE EXCEPTION 'Four-way matching is disabled for this organisation';
  END IF;
  fingerprint := md5(jsonb_build_object('order',_order,'receipt',_receipt,'lines',_lines)::text);
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text||_request::text,1));
  SELECT * INTO o FROM public.purchase_orders WHERE company_id=_company AND id=_order FOR UPDATE;
  IF NOT FOUND OR o.status='cancelled' THEN RAISE EXCEPTION 'Purchase order not found or closed'; END IF;
  SELECT * INTO r FROM public.purchase_order_receipts
    WHERE company_id=_company AND order_id=_order AND id=_receipt FOR UPDATE;
  IF NOT FOUND OR r.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'Receipt is unavailable for inspection'; END IF;
  SELECT * INTO prior FROM public.purchase_order_receipt_inspections
    WHERE company_id=_company AND receipt_id=_receipt AND reversed_at IS NULL;
  IF FOUND THEN
    IF prior.request_id<>_request OR prior.fingerprint<>fingerprint THEN
      RAISE EXCEPTION 'Receipt already has an inspection record';
    END IF;
    RETURN jsonb_build_object('id', prior.id, 'receiptId', _receipt);
  END IF;
  IF jsonb_array_length(_lines) <> jsonb_array_length(r.lines)
     OR (SELECT count(DISTINCT value->>'lineId') FROM jsonb_array_elements(_lines)) <> jsonb_array_length(_lines) THEN
    RAISE EXCEPTION 'Inspect every receipt line exactly once';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    line_id := nullif(item->>'lineId','')::uuid;
    accepted := nullif(item->>'acceptedQuantity','')::numeric;
    rejected := nullif(item->>'rejectedQuantity','')::numeric;
    SELECT value INTO receipt_line FROM jsonb_array_elements(r.lines)
      WHERE value->>'line_id'=line_id::text;
    IF receipt_line IS NULL OR accepted IS NULL OR rejected IS NULL OR accepted<0 OR rejected<0
       OR accepted<>round(accepted,6) OR rejected<>round(rejected,6) THEN
      RAISE EXCEPTION 'Inspection quantities must be valid non-negative decimals';
    END IF;
    received := (receipt_line->>'quantity')::numeric;
    IF accepted+rejected<>received THEN RAISE EXCEPTION 'Accepted and rejected quantities must equal the receipt quantity'; END IF;
    PERFORM 1 FROM public.purchase_order_lines WHERE company_id=_company AND order_id=_order AND id=line_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inspection line does not belong to this order'; END IF;
  END LOOP;
  INSERT INTO public.purchase_order_receipt_inspections(company_id,order_id,receipt_id,request_id,fingerprint,lines,created_by)
  VALUES(_company,_order,_receipt,_request,fingerprint,_lines,auth.uid()) RETURNING * INTO saved;
  FOR item IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    UPDATE public.purchase_order_lines SET
      quantity_inspected=quantity_inspected+(item->>'acceptedQuantity')::numeric+(item->>'rejectedQuantity')::numeric,
      quantity_accepted=quantity_accepted+(item->>'acceptedQuantity')::numeric
    WHERE company_id=_company AND order_id=_order AND id=(item->>'lineId')::uuid;
  END LOOP;
  UPDATE public.purchase_orders SET version=version+1,updated_at=now() WHERE company_id=_company AND id=_order;
  INSERT INTO public.purchase_order_events(company_id,order_id,action,actor_user_id,details)
  VALUES(_company,_order,'inspect_receipt',auth.uid(),jsonb_build_object('receipt_id',_receipt,'inspection_id',saved.id));
  PERFORM public.record_audit_event(_company,'purchase_order.inspect_receipt','purchase_order',_order,
    jsonb_build_object('receipt_id',_receipt,'inspection_id',saved.id));
  RETURN jsonb_build_object('id',saved.id,'receiptId',_receipt);
END $$;
REVOKE ALL ON FUNCTION private.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.inspect_purchase_order_receipt(
  _company uuid, _order uuid, _receipt uuid, _request uuid, _lines jsonb
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.inspect_purchase_order_receipt(_company,_order,_receipt,_request,_lines)
$$;
REVOKE ALL ON FUNCTION public.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inspect_purchase_order_receipt(uuid,uuid,uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION private.guard_four_way_po_bill_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.purchase_bills; accepted numeric; billed numeric;
BEGIN
  SELECT * INTO b FROM public.purchase_bills WHERE id=NEW.bill_id;
  IF NOT FOUND OR b.purchase_order_id IS NULL OR NEW.purchase_order_line_id IS NULL THEN RETURN NEW; END IF;
  IF NOT coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config
      WHERE company_id=b.company_id AND category='purchases'), false) THEN RETURN NEW; END IF;
  SELECT quantity_accepted INTO accepted FROM public.purchase_order_lines
    WHERE company_id=b.company_id AND order_id=b.purchase_order_id AND id=NEW.purchase_order_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inspection source line is unavailable'; END IF;
  SELECT coalesce(sum(bl.quantity),0) INTO billed FROM public.purchase_bill_lines bl
    JOIN public.purchase_bills pb ON pb.id=bl.bill_id AND pb.company_id=bl.company_id
    WHERE bl.company_id=b.company_id AND bl.purchase_order_line_id=NEW.purchase_order_line_id
      AND pb.purchase_order_id=b.purchase_order_id AND pb.status::text<>'void';
  IF billed+NEW.quantity>accepted THEN
    RAISE EXCEPTION 'Bill quantity exceeds accepted quantity from quality inspection';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_four_way_po_bill_line() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_four_way_po_bill_line BEFORE INSERT ON public.purchase_bill_lines
  FOR EACH ROW EXECUTE FUNCTION private.guard_four_way_po_bill_line();

CREATE OR REPLACE FUNCTION private.convert_purchase_order_atomic(_company uuid, _order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  o public.purchase_orders; bill uuid; terms integer; r record; line_no integer:=0;
  inputs jsonb:='[]'; item jsonb; prior_qty numeric; prior_net numeric; prior_tax numeric;
  q numeric; n bigint; t bigint; discount bigint; rounding bigint; tax_rounding bigint;
  subtotal bigint:=0; taxes bigint:=0; full_bill boolean; four_way boolean:=false;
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
 SELECT coalesce((document->>'four_way_matching')::boolean,false) INTO four_way FROM public.organisation_config WHERE company_id=_company AND category='purchases';
 SELECT greatest(0,coalesce(payment_terms_days,30)) INTO terms FROM public.contacts WHERE company_id=_company AND id=o.contact_id;
 FOR r IN SELECT * FROM public.purchase_order_lines WHERE company_id=_company AND order_id=_order ORDER BY line_no FOR UPDATE LOOP
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE company_id=_company AND id=r.account_id AND is_active AND is_postable AND archived_at IS NULL) THEN RAISE EXCEPTION 'Order account is inactive'; END IF;
  SELECT coalesce(sum(bl.quantity),0),coalesce(sum(bl.net_minor),0),coalesce(sum(bl.tax_minor),0) INTO prior_qty,prior_net,prior_tax
  FROM public.purchase_bill_lines bl JOIN public.purchase_bills b ON b.id=bl.bill_id AND b.company_id=bl.company_id
  WHERE bl.company_id=_company AND bl.purchase_order_line_id=r.id AND b.status::text<>'void';
  q:=least(r.quantity,CASE WHEN four_way THEN r.quantity_accepted ELSE r.quantity_received END)-prior_qty;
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
 INSERT INTO public.purchase_bills(company_id,contact_id,bill_number,bill_date,due_date,payment_terms_days,tax_calculation,currency_code,memo,status,subtotal_minor,tax_minor,total_minor,purchase_order_id,created_by,po_allocation_verified)
 VALUES(_company,o.contact_id,public.allocate_document_number(_company,'purchase_bill'),o.order_date,o.order_date+terms,terms,'exclusive',o.currency_code,o.memo,'draft',subtotal,taxes,subtotal+taxes,o.id,auth.uid(),true) RETURNING id INTO bill;
 FOR item IN SELECT value FROM jsonb_array_elements(inputs) LOOP
  INSERT INTO public.purchase_bill_lines(company_id,bill_id,line_no,description,account_id,quantity,unit_price_minor,discount_minor,tax_rate_bps,net_minor,tax_minor,purchase_order_line_id,po_rounding_minor,po_tax_rounding_minor)
  VALUES(_company,bill,(item->>'lineNo')::integer,item->>'description',(item->>'account')::uuid,(item->>'quantity')::numeric,(item->>'price')::bigint,(item->>'discount')::bigint,(item->>'rate')::integer,(item->>'net')::bigint,(item->>'tax')::bigint,(item->>'source')::uuid,(item->>'rounding')::bigint,(item->>'taxRounding')::bigint);
 END LOOP;
 SELECT bool_and(quantity_billed>=quantity) INTO full_bill FROM public.purchase_order_lines WHERE company_id=_company AND order_id=_order;
 PERFORM public.record_audit_event(_company,'purchase_order_converted','purchase_order',_order,jsonb_build_object('bill_id',bill,'mode','received_unbilled','fully_billed',full_bill,'four_way_matching',four_way,'posts',false));
 RETURN jsonb_build_object('billId',bill,'fullyBilled',full_bill,'status',CASE WHEN full_bill THEN 'billed' ELSE 'partially_received' END);
END $$;
REVOKE ALL ON FUNCTION private.convert_purchase_order_atomic(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.convert_purchase_order_atomic(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.reverse_purchase_order_receipt_inspection(
  _company uuid, _order uuid, _receipt uuid, _request uuid, _reason text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.purchase_orders;
  i public.purchase_order_receipt_inspections;
  item jsonb;
  line_id uuid;
  accepted numeric;
  inspected numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.authorise') THEN
    RAISE EXCEPTION 'Purchase authorisation denied' USING ERRCODE='42501';
  END IF;
  IF _request IS NULL OR length(trim(coalesce(_reason,''))) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'A reason and request ID are required to reverse an inspection';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text||_request::text,1));
  SELECT * INTO o FROM public.purchase_orders WHERE company_id=_company AND id=_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  SELECT * INTO i FROM public.purchase_order_receipt_inspections
    WHERE company_id=_company AND order_id=_order AND receipt_id=_receipt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inspection not found'; END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_order_receipt_inspections
      WHERE company_id=_company AND reverse_request_id=_request AND id<>i.id) THEN
    RAISE EXCEPTION 'Reversal request already used';
  END IF;
  IF i.reversed_at IS NOT NULL THEN
    IF i.reverse_request_id<>_request OR i.reversal_reason<>trim(_reason) THEN
      RAISE EXCEPTION 'Inspection already reversed';
    END IF;
    RETURN jsonb_build_object('id',i.id,'receiptId',_receipt);
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(i.lines) LOOP
    line_id := (item->>'lineId')::uuid;
    accepted := (item->>'acceptedQuantity')::numeric;
    inspected := accepted+(item->>'rejectedQuantity')::numeric;
    SELECT quantity_accepted INTO accepted FROM public.purchase_order_lines
      WHERE company_id=_company AND order_id=_order AND id=line_id FOR UPDATE;
    IF NOT FOUND OR accepted-(item->>'acceptedQuantity')::numeric < coalesce((
      SELECT quantity_billed FROM public.purchase_order_lines WHERE company_id=_company AND id=line_id
    ),0) THEN
      RAISE EXCEPTION 'Void or correct linked bills before reversing accepted inspection quantities';
    END IF;
    UPDATE public.purchase_order_lines SET
      quantity_accepted=quantity_accepted-(item->>'acceptedQuantity')::numeric,
      quantity_inspected=quantity_inspected-inspected
    WHERE company_id=_company AND order_id=_order AND id=line_id;
  END LOOP;
  UPDATE public.purchase_order_receipt_inspections SET reversed_at=now(),reversed_by=auth.uid(),
    reversal_reason=trim(_reason),reverse_request_id=_request WHERE id=i.id;
  UPDATE public.purchase_orders SET version=version+1,updated_at=now() WHERE company_id=_company AND id=_order;
  INSERT INTO public.purchase_order_events(company_id,order_id,action,actor_user_id,details)
  VALUES(_company,_order,'reverse_inspection',auth.uid(),jsonb_build_object('receipt_id',_receipt,'inspection_id',i.id,'reason',trim(_reason)));
  PERFORM public.record_audit_event(_company,'purchase_order.reverse_inspection','purchase_order',_order,
    jsonb_build_object('receipt_id',_receipt,'inspection_id',i.id,'reason',trim(_reason)));
  RETURN jsonb_build_object('id',i.id,'receiptId',_receipt);
END $$;
REVOKE ALL ON FUNCTION private.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reverse_purchase_order_receipt_inspection(
  _company uuid, _order uuid, _receipt uuid, _request uuid, _reason text
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.reverse_purchase_order_receipt_inspection(_company,_order,_receipt,_request,_reason)
$$;
REVOKE ALL ON FUNCTION public.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reverse_purchase_order_receipt_inspection(uuid,uuid,uuid,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_purchase_order_activity(_company uuid,_order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.view') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.purchase_orders WHERE company_id=_company AND id=_order) THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;
  RETURN jsonb_build_object(
    'receipts',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC,r.id) FROM (
      SELECT p.id,p.receipt_date,p.reference,p.created_at,p.created_by,p.reversed_at,p.reversed_by,p.reversal_reason,p.lines,
        (SELECT to_jsonb(i) FROM public.purchase_order_receipt_inspections i
          WHERE i.company_id=p.company_id AND i.receipt_id=p.id) AS inspection
      FROM public.purchase_order_receipts p WHERE p.company_id=_company AND p.order_id=_order
      ORDER BY p.created_at DESC,p.id LIMIT 200
    ) r),'[]'::jsonb),
    'history',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC,e.id)
      FROM (SELECT id,action,actor_user_id,details,created_at FROM public.purchase_order_events
        WHERE company_id=_company AND order_id=_order ORDER BY created_at DESC,id LIMIT 200) e),'[]'::jsonb),
    'bills',coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.bill_date DESC,b.id)
      FROM (SELECT id,bill_number,bill_date,status,total_minor,currency_code FROM public.purchase_bills
        WHERE company_id=_company AND purchase_order_id=_order ORDER BY bill_date DESC,id LIMIT 200) b),'[]'::jsonb),
    'returns',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC,t.id)
      FROM (SELECT id,return_date,reference,reason,created_at,created_by,reversed_at,reversed_by,reversal_reason,lines
        FROM public.purchase_order_returns WHERE company_id=_company AND order_id=_order ORDER BY created_at DESC,id LIMIT 200) t),'[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.get_purchase_order_activity(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_purchase_order_activity(uuid,uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
