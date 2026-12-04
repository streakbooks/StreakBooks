-- Operational supplier returns against unbilled received PO quantities.
-- Returns reduce the currently received quantity; they do not post inventory or GL entries.
CREATE TABLE public.purchase_order_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  return_date date NOT NULL,
  reference text CHECK (length(reference) <= 200),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 2000),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversed_by uuid REFERENCES auth.users(id),
  reversal_reason text,
  reverse_request_id uuid,
  UNIQUE (company_id, request_id),
  UNIQUE (company_id, reverse_request_id)
);

CREATE INDEX purchase_order_returns_order
  ON public.purchase_order_returns(company_id, order_id, created_at DESC, id);
ALTER TABLE public.purchase_order_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_order_returns_read ON public.purchase_order_returns
  FOR SELECT TO authenticated USING (public.has_company_permission(company_id, 'purchases.view'));
REVOKE ALL ON public.purchase_order_returns FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_order_returns TO authenticated;

COMMENT ON COLUMN public.purchase_order_lines.quantity_received IS
  'Current unreturned goods accepted from suppliers. Operational only; does not post to the ledger.';

CREATE FUNCTION private.create_purchase_order_return(
  _company uuid,
  _order uuid,
  _request uuid,
  _date date,
  _reference text,
  _reason text,
  _lines jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.purchase_orders;
  current_return public.purchase_order_returns;
  source_receipt public.purchase_order_receipts;
  item jsonb;
  target uuid;
  source_id uuid;
  qty numeric;
  source_qty numeric;
  previously_returned numeric;
  pol public.purchase_order_lines;
  fingerprint text;
  changed integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  IF _request IS NULL OR _date IS NULL OR length(coalesce(_reference, '')) > 200
     OR length(trim(coalesce(_reason, ''))) NOT BETWEEN 3 AND 2000
     OR jsonb_typeof(_lines) IS DISTINCT FROM 'array'
     OR jsonb_array_length(_lines) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid supplier return';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(_lines)) <>
     (SELECT count(DISTINCT (value->>'lineId') || ':' || (value->>'receiptId'))
      FROM jsonb_array_elements(_lines)) THEN
    RAISE EXCEPTION 'Return lines must be unique by order line and source receipt';
  END IF;
  fingerprint := md5(jsonb_build_object(
    'order', _order, 'date', _date, 'reference', coalesce(trim(_reference), ''),
    'reason', trim(_reason), 'lines', _lines
  )::text);

  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text || ':workflow-reset', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text || _request::text, 1));
  SELECT * INTO o FROM public.purchase_orders
    WHERE company_id = _company AND id = _order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  SELECT * INTO current_return FROM public.purchase_order_returns
    WHERE company_id = _company AND request_id = _request;
  IF FOUND THEN
    IF current_return.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'Return request already used for different data';
    END IF;
    RETURN jsonb_build_object(
      'id', o.id, 'status', o.status, 'version', o.version, 'returnId', current_return.id
    );
  END IF;
  IF o.status NOT IN ('sent', 'partially_received') OR o.approval_state <> 'approved'
     OR _date < o.order_date OR _date > current_date THEN
    RAISE EXCEPTION 'Return unbilled goods only from an approved, open order and on a valid date';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    target := nullif(item->>'lineId', '')::uuid;
    source_id := nullif(item->>'receiptId', '')::uuid;
    qty := nullif(item->>'quantity', '')::numeric;
    IF target IS NULL OR source_id IS NULL OR qty IS NULL OR qty <= 0
       OR qty > 1000000000 OR qty <> round(qty, 6) THEN
      RAISE EXCEPTION 'Enter a valid positive return quantity with up to six decimals';
    END IF;
    SELECT * INTO source_receipt FROM public.purchase_order_receipts
      WHERE company_id = _company AND order_id = _order AND id = source_id FOR UPDATE;
    IF NOT FOUND OR source_receipt.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Source receipt is missing, reversed, or belongs to another order';
    END IF;
    SELECT coalesce(sum((entry.value->>'quantity')::numeric), 0) INTO source_qty
      FROM jsonb_array_elements(source_receipt.lines) entry(value)
      WHERE entry.value->>'line_id' = target::text;
    IF source_qty <= 0 THEN RAISE EXCEPTION 'Order line was not recorded on the source receipt'; END IF;
    SELECT * INTO pol FROM public.purchase_order_lines
      WHERE company_id = _company AND order_id = _order AND id = target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Return line does not belong to this purchase order'; END IF;
    SELECT coalesce(sum((entry.value->>'quantity')::numeric), 0) INTO previously_returned
      FROM public.purchase_order_returns r,
           LATERAL jsonb_array_elements(r.lines) entry(value)
      WHERE r.company_id = _company AND r.order_id = _order AND r.reversed_at IS NULL
        AND entry.value->>'receipt_id' = source_id::text
        AND entry.value->>'line_id' = target::text;
    IF qty > source_qty - previously_returned OR qty > pol.quantity_received - pol.quantity_billed THEN
      RAISE EXCEPTION 'Return exceeds the unreturned, unbilled received quantity';
    END IF;
    UPDATE public.purchase_order_lines
      SET quantity_received = quantity_received - qty
      WHERE company_id = _company AND order_id = _order AND id = target;
    changed := changed + 1;
  END LOOP;

  INSERT INTO public.purchase_order_returns(
    company_id, order_id, request_id, fingerprint, return_date, reference, reason, lines, created_by
  ) VALUES (
    _company, _order, _request, fingerprint, _date, nullif(trim(_reference), ''), trim(_reason),
    (SELECT jsonb_agg(jsonb_build_object(
      'line_id', value->>'lineId', 'receipt_id', value->>'receiptId',
      'quantity', (value->>'quantity')::numeric
    )) FROM jsonb_array_elements(_lines)), auth.uid()
  ) RETURNING * INTO current_return;
  UPDATE public.purchase_orders
    SET status = CASE WHEN EXISTS (
      SELECT 1 FROM public.purchase_order_lines
      WHERE company_id = _company AND order_id = _order AND quantity_received > 0
    ) THEN 'partially_received'::public.po_status ELSE 'sent'::public.po_status END,
    version = version + 1, updated_at = now()
    WHERE company_id = _company AND id = _order RETURNING * INTO o;
  INSERT INTO public.purchase_order_events(company_id, order_id, action, actor_user_id, details)
    VALUES (_company, _order, 'return', auth.uid(), jsonb_build_object(
      'return_id', current_return.id, 'reference', current_return.reference,
      'reason', current_return.reason, 'date', _date, 'line_count', changed, 'posts', false
    ));
  PERFORM public.record_audit_event(_company, 'purchase_order.return', 'purchase_order', _order,
    jsonb_build_object('return_id', current_return.id, 'reason', current_return.reason, 'posts', false));
  RETURN jsonb_build_object('id', o.id, 'status', o.status, 'version', o.version, 'returnId', current_return.id);
END $$;

CREATE FUNCTION public.create_purchase_order_return(
  _company uuid, _order uuid, _request uuid, _date date, _reference text, _reason text, _lines jsonb
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.create_purchase_order_return(_company, _order, _request, _date, _reference, _reason, _lines)
$$;

CREATE FUNCTION private.reverse_purchase_order_return(
  _company uuid, _order uuid, _return uuid, _request uuid, _reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.purchase_orders;
  current_return public.purchase_order_returns;
  item jsonb;
  qty numeric;
  pol public.purchase_order_lines;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  IF _request IS NULL OR length(trim(coalesce(_reason, ''))) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'A return reversal reason and request ID are required';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text || ':workflow-reset', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text || _request::text, 1));
  SELECT * INTO o FROM public.purchase_orders
    WHERE company_id = _company AND id = _order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found'; END IF;
  SELECT * INTO current_return FROM public.purchase_order_returns
    WHERE company_id = _company AND order_id = _order AND id = _return FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found in this order'; END IF;
  IF current_return.reversed_at IS NOT NULL THEN
    IF current_return.reverse_request_id <> _request OR current_return.reversal_reason <> trim(_reason) THEN
      RAISE EXCEPTION 'Return already reversed';
    END IF;
    RETURN jsonb_build_object('id', o.id, 'status', o.status, 'version', o.version, 'returnId', current_return.id);
  END IF;
  IF o.status IN ('cancelled', 'billed') THEN RAISE EXCEPTION 'Closed orders cannot change'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(current_return.lines) LOOP
    qty := (item->>'quantity')::numeric;
    SELECT * INTO pol FROM public.purchase_order_lines
      WHERE company_id = _company AND order_id = _order AND id = (item->>'line_id')::uuid FOR UPDATE;
    IF NOT FOUND OR pol.quantity_received + qty > pol.quantity THEN
      RAISE EXCEPTION 'Return reversal would exceed the outstanding ordered quantity';
    END IF;
    UPDATE public.purchase_order_lines SET quantity_received = quantity_received + qty
      WHERE company_id = _company AND order_id = _order AND id = pol.id;
  END LOOP;
  UPDATE public.purchase_order_returns
    SET reversed_at = now(), reversed_by = auth.uid(), reversal_reason = trim(_reason), reverse_request_id = _request
    WHERE company_id = _company AND id = _return;
  UPDATE public.purchase_orders
    SET status = CASE WHEN EXISTS (
      SELECT 1 FROM public.purchase_order_lines
      WHERE company_id = _company AND order_id = _order AND quantity_received > 0
    ) THEN 'partially_received'::public.po_status ELSE 'sent'::public.po_status END,
    version = version + 1, updated_at = now()
    WHERE company_id = _company AND id = _order RETURNING * INTO o;
  INSERT INTO public.purchase_order_events(company_id, order_id, action, actor_user_id, details)
    VALUES (_company, _order, 'reverse_return', auth.uid(), jsonb_build_object('return_id', _return, 'reason', trim(_reason)));
  PERFORM public.record_audit_event(_company, 'purchase_order.reverse_return', 'purchase_order', _order,
    jsonb_build_object('return_id', _return, 'reason', trim(_reason), 'posts', false));
  RETURN jsonb_build_object('id', o.id, 'status', o.status, 'version', o.version, 'returnId', current_return.id);
END $$;

CREATE FUNCTION public.reverse_purchase_order_return(
  _company uuid, _order uuid, _return uuid, _request uuid, _reason text
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.reverse_purchase_order_return(_company, _order, _return, _request, _reason)
$$;

CREATE OR REPLACE FUNCTION public.get_purchase_order_activity(_company uuid, _order uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.view') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.purchase_orders WHERE company_id = _company AND id = _order) THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;
  RETURN jsonb_build_object(
    'receipts', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY created_at DESC, id) FROM (
      SELECT id, receipt_date, reference, created_at, created_by, reversed_at, reversed_by, reversal_reason, lines
      FROM public.purchase_order_receipts WHERE company_id = _company AND order_id = _order
      ORDER BY created_at DESC, id LIMIT 200
    ) r), '[]'::jsonb),
    'returns', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY created_at DESC, id) FROM (
      SELECT id, return_date, reference, reason, created_at, created_by, reversed_at, reversed_by,
             reversal_reason, lines
      FROM public.purchase_order_returns WHERE company_id = _company AND order_id = _order
      ORDER BY created_at DESC, id LIMIT 200
    ) r), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY created_at DESC, id) FROM (
      SELECT id, action, actor_user_id, details, created_at
      FROM public.purchase_order_events WHERE company_id = _company AND order_id = _order
      ORDER BY created_at DESC, id LIMIT 200
    ) e), '[]'::jsonb),
    'bills', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY bill_date DESC, id) FROM (
      SELECT id, bill_number, bill_date, status, total_minor, currency_code
      FROM public.purchase_bills WHERE company_id = _company AND purchase_order_id = _order
      ORDER BY bill_date DESC, id LIMIT 200
    ) b), '[]'::jsonb)
  );
END $$;

REVOKE ALL ON FUNCTION private.create_purchase_order_return(uuid,uuid,uuid,date,text,text,jsonb),
  public.create_purchase_order_return(uuid,uuid,uuid,date,text,text,jsonb),
  private.reverse_purchase_order_return(uuid,uuid,uuid,uuid,text),
  public.reverse_purchase_order_return(uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.create_purchase_order_return(uuid,uuid,uuid,date,text,text,jsonb),
  public.create_purchase_order_return(uuid,uuid,uuid,date,text,text,jsonb),
  private.reverse_purchase_order_return(uuid,uuid,uuid,uuid,text),
  public.reverse_purchase_order_return(uuid,uuid,uuid,uuid,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
