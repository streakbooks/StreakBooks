RESET ROLE;
UPDATE public.organisation_config SET document=document || '{"three_way_matching":true,"four_way_matching":true}'::jsonb
 WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; o jsonb; ref text; result jsonb;
BEGIN
 o:=public.po_test_open_order(gen_random_uuid(),3,'Receiving queue');
 SELECT order_number INTO STRICT ref FROM public.purchase_orders WHERE id=(o->>'id')::uuid;
 result:=public.browse_purchase_orders(c,ref,'outstanding',1,1);
 PERFORM public.po_test_assert(result#>>'{rows,0,outstanding_lines}'='1' AND result->>'total'='1','open order appears before receipt');
 PERFORM public.receive_purchase_order(c,(o->>'id')::uuid,gen_random_uuid(),'2026-11-18','GR-queue',
   jsonb_build_array(jsonb_build_object('lineId',o->>'lineId','receiveQuantity',1)));
 result:=public.browse_purchase_orders(c,ref,'inspection',1,1);
 PERFORM public.po_test_assert(result#>>'{rows,0,inspection_lines}'='1' AND result#>>'{rows,0,outstanding_lines}'='1','partial delivery can need both receipt and inspection');
 PERFORM public.po_test_assert(public.browse_purchase_orders(c,ref,'billable',1,1)->>'total'='0','uninspected receipt excluded from billable queue');
 PERFORM public.po_test_assert(public.browse_purchase_orders(c,ref,'inspection',2,1)->'rows'='[]'::jsonb,'inspection filter applied before pagination');
END $$;
RESET ROLE;
UPDATE public.organisation_config SET document=document || '{"three_way_matching":false,"four_way_matching":false}'::jsonb
 WHERE company_id='10000000-0000-4000-8000-000000000001' AND category='purchases';
