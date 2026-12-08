DROP FUNCTION public.browse_supplier_payments(uuid,text,text,integer);
DROP INDEX public.supplier_payments_browse_idx;
NOTIFY pgrst,'reload schema';
