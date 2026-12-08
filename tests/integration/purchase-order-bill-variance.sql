RESET ROLE;
UPDATE public.organisation_config
  SET document=jsonb_set(jsonb_set(document,'{three_way_matching}','false'::jsonb),'{four_way_matching}','false'::jsonb)
  WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE
  c uuid := '10000000-0000-4000-8000-000000000001';
  order_result jsonb; receipt_result jsonb; bill_result jsonb; update_result jsonb;
  bill_ref uuid; bill_line_id uuid; source_line_id uuid; stamp timestamptz;
BEGIN
  order_result := public.po_test_open_order(gen_random_uuid(),1,'Invoice variance item');
  source_line_id := (order_result->>'lineId')::uuid;
  receipt_result := public.receive_purchase_order(c,(order_result->>'id')::uuid,gen_random_uuid(),
    '2026-11-18','GR-variance',jsonb_build_array(jsonb_build_object('lineId',source_line_id,'receiveQuantity',1)));
  bill_result := public.convert_purchase_order_atomic(c,(order_result->>'id')::uuid);
  bill_ref := (bill_result->>'billId')::uuid;
  SELECT id INTO bill_line_id FROM public.purchase_bill_lines pbl WHERE pbl.bill_id=bill_ref;
  SELECT updated_at INTO stamp FROM public.purchase_bills b WHERE b.id=bill_ref;

  PERFORM public.po_test_error(format(
    'SELECT public.update_purchase_order_bill_line_price_atomic(%L,%L,%L,101,1,%L,NULL)',c,bill_ref,bill_line_id,stamp),
    '%variance reason%','zero tolerance refuses an undocumented supplier invoice variance');
  INSERT INTO public.po_test_context(key,value) VALUES ('variance_bill',bill_ref),('variance_line',bill_line_id);
END $$;
RESET ROLE;
SELECT public.po_test_error(
  $q$UPDATE public.organisation_config SET document=jsonb_set(document,'{po_price_tolerance_minor}','-1'::jsonb) WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases'$q$,
  '%out of range%','database rejects negative purchase invoice tolerance settings'
);
UPDATE public.organisation_config
  SET document=jsonb_set(document,'{po_price_tolerance_minor}','5'::jsonb)
  WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE c uuid := '10000000-0000-4000-8000-000000000001'; bill_id uuid; bill_line_id uuid; stamp timestamptz; update_result jsonb;
BEGIN
  SELECT value INTO bill_id FROM public.po_test_context WHERE key='variance_bill';
  SELECT value INTO bill_line_id FROM public.po_test_context WHERE key='variance_line';
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  update_result := public.update_purchase_order_bill_line_price_atomic(c,bill_id,bill_line_id,101,1,stamp,NULL);
  PERFORM public.po_test_assert((update_result->>'netMinor')::bigint=100 AND (update_result->>'taxMinor')::bigint=20,
    'within-amount-tolerance invoice unit price recalculates net and tax');
  PERFORM public.po_test_assert((SELECT subtotal_minor=100 AND tax_minor=20 AND total_minor=120 FROM public.purchase_bills WHERE id=bill_id),
    'line and bill header totals update atomically');
  PERFORM public.po_test_assert(public.validate_purchase_order_bill(c,bill_id)->>'status'='pass',
    'purchase-order bill matching accepts price variance within policy');
  PERFORM public.po_test_assert(EXISTS(SELECT 1 FROM public.audit_events WHERE company_id=c AND entity_id=bill_id AND action='purchase_order_bill_line_price_updated'),
    'supplier invoice price amendment writes audit history');
  PERFORM public.po_test_error(format(
    'UPDATE public.purchase_bill_lines SET unit_price_minor=102 WHERE id=%L',bill_line_id),
    '%atomic invoice-price workflow%','direct line update cannot bypass the amendment RPC');
  PERFORM set_config('streakbooks.po_bill_price_amendment',bill_id::text,true);
  PERFORM public.po_test_error(format(
    'UPDATE public.purchase_bill_lines SET unit_price_minor=102 WHERE id=%L',bill_line_id),
    '%atomic invoice-price workflow%','caller-forged amendment GUC cannot bypass the protected transaction context');
  PERFORM set_config('streakbooks.po_bill_price_amendment','',true);
  PERFORM public.po_test_error(format(
    'SELECT public.update_purchase_order_bill_line_price_atomic(%L,%L,%L,102,1,%L,NULL)',c,bill_id,bill_line_id,stamp,NULL),
    '%reload%','stale invoice price amendment rejected');
END $$;
RESET ROLE;
UPDATE public.organisation_config SET document=jsonb_set(jsonb_set(document,'{po_price_tolerance_minor}','0'::jsonb),'{po_price_tolerance_bps}','100'::jsonb)
  WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE c uuid := '10000000-0000-4000-8000-000000000001'; bill_id uuid; bill_line_id uuid; stamp timestamptz; result jsonb; exception_id uuid;
BEGIN
  SELECT value INTO bill_id FROM public.po_test_context WHERE key='variance_bill';
  SELECT value INTO bill_line_id FROM public.po_test_context WHERE key='variance_line';
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  result := public.update_purchase_order_bill_line_price_atomic(c,bill_id,bill_line_id,102,1,stamp,'Supplier confirmed a higher invoice price after the order was approved.');
  exception_id := (result->>'exceptionId')::uuid;
  PERFORM public.po_test_assert(result->>'exceptionStatus'='pending','out-of-policy supplier price is captured as a pending exception');
  PERFORM public.po_test_error(format(
    'UPDATE public.purchase_bill_variance_exceptions SET status=%L WHERE id=%L','approved',exception_id),
    '%permission denied%','authenticated users cannot directly alter exception decisions');
  PERFORM public.po_test_assert(public.validate_purchase_order_bill(c,bill_id)->>'status'='fail','pending exception keeps the PO bill blocked from authorization');
  RESET ROLE;
  UPDATE public.organisation_config SET document=document || '{"po_price_tolerance_minor":100,"po_price_tolerance_bps":0}'::jsonb
    WHERE company_id=c AND category='purchases';
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  result := public.validate_purchase_order_bill(c,bill_id);
  PERFORM public.po_test_assert(result->>'status'='fail' AND result#>>'{lines,0,status}'='fail',
    'pending line and bill stay blocked after tolerance increase');
  PERFORM public.po_test_error(format('SELECT public.authorise_purchase_order_bill_atomic(%L,%L)',c,bill_id),
    '%matching failed%','pending exception prevents direct posting after policy change');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  PERFORM public.po_test_error(format('SELECT public.update_purchase_order_bill_line_price_atomic(%L,%L,%L,102,1,%L,NULL)',c,bill_id,bill_line_id,stamp),
    '%Correct the invoice amount%','unchanged amount cannot clear pending decision');
  RESET ROLE;
  UPDATE public.organisation_config SET document=document || '{"po_price_tolerance_minor":0,"po_price_tolerance_bps":100}'::jsonb
    WHERE company_id=c AND category='purchases';
  SET LOCAL ROLE authenticated;
  PERFORM public.po_test_assert(EXISTS(SELECT 1 FROM public.audit_events WHERE company_id=c AND entity_id=bill_id AND action='purchase_bill_variance_exception_submitted'),'exception submission writes immutable audit history');

  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000004"}',true);
  PERFORM public.po_test_error(format(
    'SELECT public.resolve_purchase_bill_variance_exception_atomic(%L,%L,%L,%L)',c,exception_id,'approve','Reviewed against supplier quote.'),
    '%Purchase authorisation denied%','view-only role cannot resolve an invoice variance exception');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  PERFORM public.po_test_error(format(
    'SELECT public.resolve_purchase_bill_variance_exception_atomic(%L,%L,%L,%L)',c,exception_id,'approve','Reviewed against supplier quote.'),
    '%creator cannot resolve%','exception creator cannot approve their own variance');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  PERFORM public.resolve_purchase_bill_variance_exception_atomic(c,exception_id,'approve','Approved against the supplier quotation and delegated authority.');
  PERFORM public.po_test_assert(public.validate_purchase_order_bill(c,bill_id)->>'status'='pass','separate authorized approval clears the current matching exception');
  PERFORM public.po_test_assert(EXISTS(SELECT 1 FROM public.audit_events WHERE company_id=c AND entity_id=bill_id AND action='purchase_bill_variance_exception_approve'),'exception resolution writes an audit event');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  result := public.update_purchase_order_bill_line_price_atomic(c,bill_id,bill_line_id,103,1,stamp,'Supplier invoice reflects a further documented freight adjustment.');
  exception_id := (result->>'exceptionId')::uuid;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  PERFORM public.resolve_purchase_bill_variance_exception_atomic(c,exception_id,'reject','Rejected because freight was not authorized in the supplier agreement.');
  PERFORM public.po_test_assert(public.validate_purchase_order_bill(c,bill_id)->>'status'='fail','rejected exception remains blocked pending invoice correction');
  RESET ROLE;
  UPDATE public.organisation_config SET document=document || '{"po_price_tolerance_minor":100,"po_price_tolerance_bps":0}'::jsonb
    WHERE company_id=c AND category='purchases';
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
  result := public.validate_purchase_order_bill(c,bill_id);
  PERFORM public.po_test_assert(result->>'status'='fail' AND result#>>'{lines,0,status}'='fail',
    'rejected line and bill stay blocked after tolerance increase');
  PERFORM public.po_test_error(format('SELECT public.authorise_purchase_order_bill_atomic(%L,%L)',c,bill_id),
    '%matching failed%','rejected exception prevents direct posting after policy change');
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  PERFORM public.po_test_error(format('SELECT public.update_purchase_order_bill_line_price_atomic(%L,%L,%L,103,1,%L,NULL)',c,bill_id,bill_line_id,stamp),
    '%Correct the invoice amount%','unchanged amount cannot clear rejected decision');
  RESET ROLE;
  UPDATE public.organisation_config SET document=document || '{"po_price_tolerance_minor":0,"po_price_tolerance_bps":100}'::jsonb
    WHERE company_id=c AND category='purchases';
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
  SELECT updated_at INTO stamp FROM public.purchase_bills WHERE id=bill_id;
  PERFORM public.update_purchase_order_bill_line_price_atomic(c,bill_id,bill_line_id,100,1,stamp,NULL);
  PERFORM public.po_test_assert(public.validate_purchase_order_bill(c,bill_id)->>'status'='pass','correcting a rejected invoice variance restores exact matching');
  PERFORM public.po_test_assert((SELECT count(*)=0 FROM public.journals WHERE source_id=bill_id),
    'capturing supplier invoice variance never posts a journal');
END $$;
RESET ROLE;
