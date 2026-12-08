RESET ROLE;
INSERT INTO public.purchase_bills(id,company_id,contact_id,bill_date,due_date,currency_code,status,total_minor,posted_journal_id,created_by)
SELECT ('80000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
 current_date,current_date,CASE WHEN i=2 THEN 'USD' ELSE 'JPY' END,'authorised',50,gen_random_uuid(),'00000000-0000-4000-8000-000000000001'
FROM generate_series(1,3) i;
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; p uuid; items jsonb; result jsonb;
BEGIN
 SELECT id INTO STRICT p FROM public.supplier_payments WHERE reference='old_10%';
 items:='[{"billId":"80000000-0000-4000-8000-000000000001","amountMinor":50},{"billId":"80000000-0000-4000-8000-000000000002","amountMinor":50}]';
 PERFORM public.po_test_error(format('SELECT public.allocate_supplier_payment_atomic(%L,%L,100,%L)',c,p,items),'%same supplier and currency%','currency mismatch aborts entire allocation');
 PERFORM public.po_test_assert((SELECT amount_paid_minor=0 FROM public.purchase_bills WHERE id=(items->0->>'billId')::uuid),'first bill unchanged after second bill failure');
 items:=items-1;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000004"}',true);
 PERFORM public.po_test_error(format('SELECT public.allocate_supplier_payment_atomic(%L,%L,100,%L)',c,p,items),'%permission required%','viewer cannot allocate');
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
 result:=public.allocate_supplier_payment_atomic(c,p,100,items);
 PERFORM public.po_test_assert(result->>'remainingMinor'='50' AND EXISTS(SELECT FROM public.purchase_bills WHERE id=(items->0->>'billId')::uuid AND status='paid' AND amount_paid_minor=50),'partial payment application settles bill');
 PERFORM public.po_test_error(format('SELECT public.allocate_supplier_payment_atomic(%L,%L,100,%L)',c,p,items),'%balance changed%','stale retry cannot apply twice');
END $$;
RESET ROLE;
SELECT public.po_test_assert((SELECT count(*)=1 FROM public.supplier_payment_allocations),'only committed allocation survives');
