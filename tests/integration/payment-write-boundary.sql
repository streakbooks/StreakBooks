SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ DECLARE t text;
BEGIN
 PERFORM public.po_test_assert(public.has_company_permission('10000000-0000-4000-8000-000000000001','purchases.payment'),'test actor has payment permission');
 FOREACH t IN ARRAY ARRAY['supplier_payments','supplier_payment_allocations'] LOOP
  PERFORM public.po_test_error(format('INSERT INTO public.%I DEFAULT VALUES',t),'%permission denied%',t||' direct insert denied');
  PERFORM public.po_test_error(format('UPDATE public.%I SET amount_minor=1',t),'%permission denied%',t||' direct amendment denied');
  PERFORM public.po_test_error(format('DELETE FROM public.%I',t),'%permission denied%',t||' direct deletion denied');
  PERFORM public.po_test_assert(NOT has_table_privilege(current_user,'public.'||t,'TRUNCATE'),t||' truncate denied');
 END LOOP;
END $$;
RESET ROLE;
-- Exercise restrictive policies separately, even if an administrator later grants DML.
BEGIN;
GRANT INSERT,UPDATE,DELETE ON public.supplier_payments,public.supplier_payment_allocations TO authenticated;
SET LOCAL ROLE authenticated;
DO $$ DECLARE t text; affected integer;
BEGIN
 FOREACH t IN ARRAY ARRAY['supplier_payments','supplier_payment_allocations'] LOOP
  PERFORM public.po_test_error(format('INSERT INTO public.%I(company_id,amount_minor) VALUES(%L,1)',t,'10000000-0000-4000-8000-000000000001'),'%row-level security%',t||' restrictive insert policy');
  EXECUTE format('UPDATE public.%I SET amount_minor=1',t);
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Direct update bypassed RLS'; END IF;
  EXECUTE format('DELETE FROM public.%I',t);
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Direct delete bypassed RLS'; END IF;
 END LOOP;
END $$;
ROLLBACK;
