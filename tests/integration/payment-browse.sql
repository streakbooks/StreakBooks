SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; r jsonb;
BEGIN
 r:=public.browse_supplier_payments(c,'JPY','unallocated',5);
 PERFORM public.po_test_assert(r->>'total'='105' AND jsonb_array_length(r->'rows')=5,'paid balances exclude void payments across all pages');
 r:=public.browse_supplier_payments(c,'_10%','all',1);
 PERFORM public.po_test_assert(r->>'total'='1' AND r#>>'{rows,0,currency_code}'='JPY' AND r#>>'{rows,0,reference}'='old_10%','literal search reaches historic foreign payment');
 PERFORM public.po_test_error(format('SELECT public.browse_supplier_payments(%L,%L,%L,0)',c,'','paid'),'%Invalid payment filters%','reject invalid page');
 PERFORM public.po_test_error(format('SELECT public.browse_supplier_payments(%L,%L,%L,1)',gen_random_uuid(),'','all'),'%access denied%','reject foreign company');
END $$;
RESET ROLE;
