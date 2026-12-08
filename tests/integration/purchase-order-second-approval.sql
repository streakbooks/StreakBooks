BEGIN;
RESET ROLE;
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000099');
INSERT INTO public.test_permissions SELECT '10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000099',unnest(ARRAY['purchases.view','purchases.authorise']);
UPDATE public.organisation_config SET document=document || '{"po_second_approval_minor":359}'::jsonb
WHERE category='purchases' AND company_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
DO $$
DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; o jsonb; payload jsonb; po uuid;
BEGIN
 payload:=jsonb_build_object('requestId',gen_random_uuid(),'contactId','30000000-0000-4000-8000-000000000001','orderDate','2026-11-18','currencyCode','GBP','lines',jsonb_build_array(jsonb_build_object('description','Approval item','accountId','20000000-0000-4000-8000-000000000001','quantity',3,'unitPriceMinor',100,'discountMinor',1,'taxRateBps',2000)));
 o:=public.save_purchase_order_atomic(c,payload);
 po:=(o->>'id')::uuid;
 PERFORM public.manage_purchase_order(c,po,1,'submit');
 RESET ROLE;
 UPDATE public.organisation_config SET document=document-'po_second_approval_minor' WHERE category='purchases' AND company_id=c;
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000003"}',true);
 o:=public.manage_purchase_order(c,po,2,'approve');
 PERFORM public.po_test_assert(o->>'approval_state'='pending' AND EXISTS(SELECT FROM public.purchase_orders WHERE id=po AND first_reviewer_id=auth.uid() AND approved_by IS NULL AND second_approval_threshold_minor=359),'threshold equality requires second reviewer despite subsequent settings change');
 PERFORM public.po_test_error(format('SELECT public.manage_purchase_order(%L,%L,3,%L)',c,po,'approve'),'%different independent%','first reviewer cannot approve twice');
 PERFORM public.po_test_error(format('SELECT public.manage_purchase_order(%L,%L,3,%L)',c,po,'send'),'%Approve this order%','first review cannot release order');
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099"}',true);
 o:=public.manage_purchase_order(c,po,3,'approve');
 PERFORM public.po_test_assert(o->>'approval_state'='approved' AND EXISTS(SELECT FROM public.purchase_orders WHERE id=po AND approved_by=auth.uid() AND first_reviewer_id<>auth.uid()),'independent final reviewer releases order');
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',true);
 PERFORM public.manage_purchase_order(c,po,4,'reset');
 PERFORM public.po_test_assert(EXISTS(SELECT FROM public.purchase_orders WHERE id=po AND first_reviewer_id IS NULL AND second_approval_threshold_minor IS NULL),'withdrawal clears previous review');
 RESET ROLE;
 UPDATE public.organisation_config SET document=document || '{"po_second_approval_minor":0}'::jsonb WHERE category='purchases' AND company_id=c;
 SET LOCAL ROLE authenticated;
 PERFORM public.manage_purchase_order(c,po,5,'submit');
 INSERT INTO public.po_test_context(key,value) VALUES('dual_race',po);
 RESET ROLE;
 UPDATE public.organisation_config SET document=document-'po_second_approval_minor' WHERE category='purchases' AND company_id=c;
END $$;
COMMIT;
