DROP FUNCTION IF EXISTS public.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb);
DROP FUNCTION IF EXISTS private.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb);
NOTIFY pgrst, 'reload schema';
