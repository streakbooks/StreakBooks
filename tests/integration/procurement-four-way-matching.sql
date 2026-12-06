UPDATE public.organisation_config
SET document = document || '{"three_way_matching":true,"four_way_matching":true}'::jsonb,
    version = version + 1, updated_at = now()
WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';

DO $$
BEGIN
  BEGIN
    UPDATE public.organisation_config
    SET document = document || '{"three_way_matching":false}'::jsonb
    WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
    RAISE EXCEPTION 'TEST expected four-way dependency validation';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%requires three-way matching%' THEN RAISE; END IF;
  END;
  PERFORM public.po_test_assert(true, 'four-way matching requires three-way matching');
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE
  c uuid := '10000000-0000-4000-8000-000000000001';
  o jsonb;
  received jsonb;
  inspected jsonb;
  bill jsonb;
  request_id uuid := gen_random_uuid();
  line_id uuid;
  receipt_id uuid;
  inspection_id uuid;
  journal_count bigint;
BEGIN
  SELECT count(*) INTO journal_count FROM public.journals;
  o := public.save_purchase_order_atomic(c, jsonb_build_object(
    'requestId',gen_random_uuid(),'contactId','30000000-0000-4000-8000-000000000001',
    'orderDate','2026-11-18','currencyCode','GBP',
    'lines',jsonb_build_array(jsonb_build_object('description','Inspected goods',
      'accountId','20000000-0000-4000-8000-000000000001','quantity',2,
      'unitPriceMinor',100,'discountMinor',0,'taxRateBps',0))));
  SELECT id INTO line_id FROM public.purchase_order_lines WHERE order_id=(o->>'id')::uuid;
  o := public.manage_purchase_order(c,(o->>'id')::uuid,1,'submit');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  o := public.manage_purchase_order(c,(o->>'id')::uuid,2,'approve');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  o := public.manage_purchase_order(c,(o->>'id')::uuid,3,'send');
  received := public.receive_purchase_order(c,(o->>'id')::uuid,gen_random_uuid(),'2026-11-18','Q-1',
    jsonb_build_array(jsonb_build_object('lineId',line_id,'receiveQuantity',1)));
  receipt_id := (received->>'receiptId')::uuid;
  PERFORM public.po_test_error(format(
    'SELECT public.convert_purchase_order_atomic(%L,%L)',c,o->>'id'),
    '%Nothing to bill. Receive goods before converting%','four-way matching blocks bills before inspection');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000004"}',true);
  PERFORM public.po_test_error(format(
    'SELECT public.inspect_purchase_order_receipt(%L,%L,%L,%L,%L)',c,o->>'id',receipt_id,
    gen_random_uuid(),jsonb_build_array(jsonb_build_object('lineId',line_id,'acceptedQuantity',1,'rejectedQuantity',0))::text),
    '%authorisation denied%','view-only user cannot inspect receipts');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  inspected := public.inspect_purchase_order_receipt(c,(o->>'id')::uuid,receipt_id,request_id,
    jsonb_build_array(jsonb_build_object('lineId',line_id,'acceptedQuantity',0.5,'rejectedQuantity',0.5)));
  inspection_id := (inspected->>'id')::uuid;
  PERFORM public.po_test_assert((SELECT quantity_inspected=1 AND quantity_accepted=0.5
    FROM public.purchase_order_lines WHERE id=line_id),'inspection stores accepted and rejected quantities');
  PERFORM public.po_test_error(format(
    'SELECT public.reverse_purchase_receipt(%L,%L,%L,%L,%L)',c,o->>'id',receipt_id,gen_random_uuid(),'Wrong receipt'),
    '%reverse quality inspection%','receipt reversal requires inspection reversal first');
  bill := public.convert_purchase_order_atomic(c,(o->>'id')::uuid);
  PERFORM public.po_test_assert((SELECT sum(quantity)=0.5 FROM public.purchase_bill_lines
    WHERE bill_id=(bill->>'billId')::uuid),'bill conversion includes accepted quantity only');
  PERFORM public.po_test_error(format(
    'SELECT public.reverse_purchase_order_receipt_inspection(%L,%L,%L,%L,%L)',c,o->>'id',receipt_id,
    gen_random_uuid(),'Correction requested'),
    '%Void or correct linked bills%','inspection cannot be reversed below quantities already billed');
  PERFORM public.po_test_assert((SELECT quantity_inspected=1 AND quantity_accepted=0.5
    FROM public.purchase_order_lines WHERE id=line_id),'rejected quantity remains non-billable');
  PERFORM public.po_test_assert((SELECT count(*)=journal_count FROM public.journals),
    'inspection and draft bill conversion do not post journals');
  PERFORM public.po_test_assert((SELECT id=inspection_id AND reversed_at IS NULL
    FROM public.purchase_order_receipt_inspections WHERE id=inspection_id),'inspection remains auditable');
END $$;
RESET ROLE;
