SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ BEGIN
 PERFORM public.allocate_supplier_payment_atomic('10000000-0000-4000-8000-000000000001',
 (SELECT id FROM public.supplier_payments WHERE reference='old_10%'),50,
 '[{"billId":"80000000-0000-4000-8000-000000000003","amountMinor":20}]');
EXCEPTION WHEN serialization_failure THEN
 IF SQLERRM NOT LIKE 'Payment balance changed%' THEN RAISE; END IF;
END $$;
