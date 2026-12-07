-- Preserve revoked privileges. Do not restore broad financial write grants during rollback.
DROP POLICY payment_no_insert ON public.supplier_payments;
DROP POLICY payment_no_update ON public.supplier_payments;
DROP POLICY payment_no_delete ON public.supplier_payments;
DROP POLICY payment_no_insert ON public.supplier_payment_allocations;
DROP POLICY payment_no_update ON public.supplier_payment_allocations;
DROP POLICY payment_no_delete ON public.supplier_payment_allocations;
NOTIFY pgrst,'reload schema';
