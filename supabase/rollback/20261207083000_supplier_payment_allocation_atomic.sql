DROP FUNCTION public.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb);
DROP FUNCTION private.allocate_supplier_payment_atomic(uuid,uuid,bigint,jsonb);
NOTIFY pgrst,'reload schema';
