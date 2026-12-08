SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE
  c uuid:='10000000-0000-4000-8000-000000000001';
  o jsonb;
  line_id uuid;
  request_id uuid:=gen_random_uuid();
  payload jsonb;
  result jsonb;
  event_count bigint;
BEGIN
  o:=public.po_test_open_order(gen_random_uuid(),4,'Supplier confirmation item');
  line_id:=(o->>'lineId')::uuid;
  payload:=jsonb_build_array(jsonb_build_object('lineId',line_id,'confirmedQuantity',3,
    'deliveryDate',current_date+5));
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000004"}',true);
  PERFORM public.po_test_error(format('SELECT public.record_purchase_order_supplier_confirmation(%L,%L,%L,%L,%L,%L)',
    c,o->>'id',request_id,'2026-11-18','SUP-ACK-1',payload::text),
    '%Purchase access denied%','view-only user cannot record supplier confirmation');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  PERFORM public.po_test_error(format('SELECT public.record_purchase_order_supplier_confirmation(%L,%L,%L,%L,%L,%L)',
    c,o->>'id',request_id,'2026-11-18','SUP-ACK-1',jsonb_build_array(jsonb_build_object(
      'lineId',line_id,'confirmedQuantity',5))::text),
    '%exceeds the outstanding order quantity%','supplier confirmation cannot exceed the unreceived ordered quantity');
  result:=public.record_purchase_order_supplier_confirmation(c,(o->>'id')::uuid,request_id,
    '2026-11-18','SUP-ACK-1',payload);
  INSERT INTO public.po_test_context(key,value) VALUES
    ('supplier_confirmation_order',(o->>'id')::uuid),
    ('supplier_confirmation_line',line_id),
    ('supplier_confirmation_request',request_id);
  PERFORM public.po_test_assert((result->>'replayed')::boolean=false,'supplier confirmation records one new event');
  SELECT count(*) INTO event_count FROM public.purchase_order_events
    WHERE order_id=(o->>'id')::uuid AND action='supplier_confirmation';
  PERFORM public.po_test_assert(event_count=1,'supplier confirmation is kept in append-only order history');
  PERFORM public.po_test_assert((SELECT acknowledged_on='2026-11-18' AND supplier_reference='SUP-ACK-1'
    AND expected_delivery_date=current_date+5 AND version=5 FROM public.purchase_orders WHERE id=(o->>'id')::uuid),
    'supplier confirmation updates header summary and version atomically');
  PERFORM public.po_test_assert((SELECT details->'lines'->0->>'confirmedQuantity'='3'
    FROM public.purchase_order_events WHERE order_id=(o->>'id')::uuid AND action='supplier_confirmation'),
    'line-level promised quantity is auditable');
  result:=public.record_purchase_order_supplier_confirmation(c,(o->>'id')::uuid,request_id,
    '2026-11-18','SUP-ACK-1',payload);
  PERFORM public.po_test_assert((result->>'replayed')::boolean=true,'same confirmation request is idempotent');
  SELECT count(*) INTO event_count FROM public.purchase_order_events
    WHERE order_id=(o->>'id')::uuid AND action='supplier_confirmation';
  PERFORM public.po_test_assert(event_count=1,'confirmation retry does not duplicate audit events');
  PERFORM public.po_test_error(format('SELECT public.record_purchase_order_supplier_confirmation(%L,%L,%L,%L,%L,%L)',
    c,o->>'id',request_id,'2026-11-18','SUP-ACK-1',jsonb_build_array(jsonb_build_object(
      'lineId',line_id,'confirmedQuantity',2))::text),
    '%already used with different details%','request id cannot be reused for changed confirmation');
END $$;
RESET ROLE;
