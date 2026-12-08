SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',false);
DO $$ BEGIN
 PERFORM public.manage_purchase_order('10000000-0000-4000-8000-000000000001',
   (SELECT value FROM public.po_test_context WHERE key='dual_race'),6,'approve');
EXCEPTION WHEN serialization_failure THEN
 IF SQLERRM NOT LIKE 'Order changed%' THEN RAISE; END IF;
END $$;
