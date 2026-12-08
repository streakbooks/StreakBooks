-- Posting, allocation, reversal and refund routines execute as their privileged owner.
-- Keep authenticated reads and prevent permissive legacy policies reopening direct writes.
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.supplier_payments FROM PUBLIC, anon, authenticated;
CREATE POLICY payment_no_insert ON public.supplier_payments AS RESTRICTIVE FOR INSERT TO authenticated,anon WITH CHECK(false);
CREATE POLICY payment_no_update ON public.supplier_payments AS RESTRICTIVE FOR UPDATE TO authenticated,anon USING(false) WITH CHECK(false);
CREATE POLICY payment_no_delete ON public.supplier_payments AS RESTRICTIVE FOR DELETE TO authenticated,anon USING(false);
ALTER TABLE public.supplier_payment_allocations ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.supplier_payment_allocations FROM PUBLIC, anon, authenticated;
CREATE POLICY payment_no_insert ON public.supplier_payment_allocations AS RESTRICTIVE FOR INSERT TO authenticated,anon WITH CHECK(false);
CREATE POLICY payment_no_update ON public.supplier_payment_allocations AS RESTRICTIVE FOR UPDATE TO authenticated,anon USING(false) WITH CHECK(false);
CREATE POLICY payment_no_delete ON public.supplier_payment_allocations AS RESTRICTIVE FOR DELETE TO authenticated,anon USING(false);
NOTIFY pgrst,'reload schema';
