SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE r jsonb; payload jsonb;
BEGIN
  payload := jsonb_build_object(
    'requestId','70000000-0000-4000-8000-000000000001',
    'title','Feature guard request',
    'justification','Verify procurement feature controls',
    'contactId','30000000-0000-4000-8000-000000000001',
    'requestedOn','2026-12-04',
    'currencyCode','GBP',
    'lines',jsonb_build_array(jsonb_build_object(
      'description','Test purchase',
      'accountId','20000000-0000-4000-8000-000000000001',
      'quantity',1,
      'unitPriceMinor',100,
      'discountMinor',0,
      'taxRateBps',0
    ))
  );
  r := public.save_purchase_requisition('10000000-0000-4000-8000-000000000001',payload);
  INSERT INTO public.po_test_context VALUES('feature_guard_requisition',(r->>'id')::uuid);
END $$;
RESET ROLE;
DO $$
BEGIN
  BEGIN
    UPDATE public.organisation_config
      SET document = jsonb_set(document,'{requisitions_enabled}','false'::jsonb)
      WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
    RAISE EXCEPTION 'TEST expected open requisitions to block feature disable';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Resolve or cancel open requisitions%' THEN RAISE; END IF;
  END;
  PERFORM public.po_test_assert(true,'open requisitions prevent feature deactivation');
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE rid uuid;
BEGIN
  SELECT value INTO rid FROM public.po_test_context WHERE key='feature_guard_requisition';
  PERFORM public.manage_purchase_requisition('10000000-0000-4000-8000-000000000001',rid,1,'cancel');
END $$;
RESET ROLE;
SELECT public.po_test_assert(NOT has_function_privilege('authenticated','private.save_purchase_requisition(uuid,jsonb)','EXECUTE'),'private requisition save cannot bypass feature policy');
SELECT public.po_test_assert(NOT has_function_privilege('authenticated','private.manage_purchase_requisition(uuid,uuid,bigint,text,text)','EXECUTE'),'private requisition decisions cannot bypass feature policy');
UPDATE public.organisation_config
  SET document = jsonb_set(document,'{requisitions_enabled}','false'::jsonb)
  WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
SELECT public.po_test_error(
  'SELECT public.browse_purchase_requisitions(''10000000-0000-4000-8000-000000000001'')',
  '%disabled for this organisation%',
  'database blocks requisition browsing when feature is disabled'
);
RESET ROLE;
UPDATE public.organisation_config
  SET document = jsonb_set(document,'{requisitions_enabled}','true'::jsonb)
  WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
