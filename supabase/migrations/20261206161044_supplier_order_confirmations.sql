-- Record internal capture of a supplier's PO acknowledgement. This never sends
-- supplier communications and does not create or post accounting transactions.
CREATE OR REPLACE FUNCTION private.record_purchase_order_supplier_confirmation(
  _company uuid, _order uuid, _request uuid, _acknowledged date, _reference text, _lines jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.purchase_orders%ROWTYPE;
  prior public.purchase_order_events%ROWTYPE;
  fingerprint text;
  item jsonb;
  line_id uuid;
  confirmed numeric;
  delivery date;
  max_delivery date;
  seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
  END IF;
  IF _request IS NULL OR _acknowledged IS NULL OR _lines IS NULL
     OR jsonb_typeof(_lines)<>'array' OR jsonb_array_length(_lines)<1 OR jsonb_array_length(_lines)>200
     OR length(coalesce(trim(_reference),''))>200 THEN
    RAISE EXCEPTION 'Invalid supplier confirmation';
  END IF;
  SELECT * INTO o FROM public.purchase_orders
    WHERE company_id=_company AND id=_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  IF o.status NOT IN ('sent','partially_received') THEN
    RAISE EXCEPTION 'Only sent or partially received orders can record supplier confirmation';
  END IF;
  IF _acknowledged<o.order_date OR _acknowledged>current_date THEN
    RAISE EXCEPTION 'Acknowledgement date must be between the order date and today';
  END IF;
  fingerprint:=md5(jsonb_build_object('acknowledgedOn',_acknowledged,'supplierReference',nullif(trim(_reference),''),'lines',_lines)::text);
  SELECT * INTO prior FROM public.purchase_order_events
    WHERE company_id=_company AND order_id=_order AND action='supplier_confirmation'
      AND details->>'request_id'=_request::text
    ORDER BY created_at DESC,id DESC LIMIT 1;
  IF FOUND THEN
    IF prior.details->>'fingerprint' IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'Supplier confirmation request was already used with different details';
    END IF;
    RETURN jsonb_build_object('id',prior.id,'orderId',_order,'status',o.status,'version',o.version,'replayed',true);
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    IF item->>'lineId' IS NULL OR item->>'confirmedQuantity' IS NULL THEN
      RAISE EXCEPTION 'Each confirmation line requires an order line and confirmed quantity';
    END IF;
    line_id:=(item->>'lineId')::uuid;
    IF line_id=ANY(seen) THEN RAISE EXCEPTION 'Each order line can appear once'; END IF;
    seen:=array_append(seen,line_id);
    IF (item->>'confirmedQuantity') !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN
      RAISE EXCEPTION 'Confirmed quantities must be positive with up to six decimal places';
    END IF;
    confirmed:=(item->>'confirmedQuantity')::numeric;
    IF confirmed<=0 OR confirmed>1000000000 THEN RAISE EXCEPTION 'Confirmed quantity must be positive'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.purchase_order_lines l
      WHERE l.company_id=_company AND l.order_id=_order AND l.id=line_id
        AND confirmed<=l.quantity-l.quantity_received) THEN
      RAISE EXCEPTION 'Confirmed quantity exceeds the outstanding order quantity';
    END IF;
    IF item ? 'deliveryDate' AND nullif(item->>'deliveryDate','') IS NOT NULL THEN
      IF NOT isfinite((item->>'deliveryDate')::date) OR (item->>'deliveryDate')::date<current_date THEN
        RAISE EXCEPTION 'Promised delivery date must be today or later';
      END IF;
      delivery:=(item->>'deliveryDate')::date;
      max_delivery:=greatest(coalesce(max_delivery,delivery),delivery);
    END IF;
  END LOOP;
  UPDATE public.purchase_orders SET acknowledged_on=_acknowledged,
    supplier_reference=coalesce(nullif(trim(_reference),''),supplier_reference),
    expected_delivery_date=CASE WHEN max_delivery IS NULL THEN expected_delivery_date
      ELSE greatest(coalesce(expected_delivery_date,max_delivery),max_delivery) END,
    version=version+1,updated_at=now()
    WHERE company_id=_company AND id=_order RETURNING * INTO o;
  INSERT INTO public.purchase_order_events(company_id,order_id,action,actor_user_id,details)
    VALUES(_company,_order,'supplier_confirmation',auth.uid(),jsonb_build_object(
      'request_id',_request,'fingerprint',fingerprint,'acknowledged_on',_acknowledged,
      'supplier_reference',nullif(trim(_reference),''),'lines',_lines,
      'summary_expected_delivery_date',max_delivery));
  RETURN jsonb_build_object('id',o.id,'orderId',_order,'status',o.status,'version',o.version,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION private.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.record_purchase_order_supplier_confirmation(
  _company uuid, _order uuid, _request uuid, _acknowledged date, _reference text, _lines jsonb
)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.record_purchase_order_supplier_confirmation(_company,_order,_request,_acknowledged,_reference,_lines)
$$;
REVOKE ALL ON FUNCTION public.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
