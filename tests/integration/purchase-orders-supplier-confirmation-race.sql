SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
SELECT public.record_purchase_order_supplier_confirmation(
  '10000000-0000-4000-8000-000000000001'::uuid,
  (SELECT value FROM public.po_test_context WHERE key='supplier_confirmation_order'),
  (SELECT value FROM public.po_test_context WHERE key='supplier_confirmation_request'),
  '2026-11-18'::date,'SUP-ACK-1'::text,
  jsonb_build_array(jsonb_build_object(
    'lineId',(SELECT value FROM public.po_test_context WHERE key='supplier_confirmation_line'),
    'confirmedQuantity',3,'deliveryDate',current_date+5)));
RESET ROLE;
