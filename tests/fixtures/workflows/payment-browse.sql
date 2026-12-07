CREATE TABLE public.supplier_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,contact_id uuid,
 payment_date date,currency_code char(3),amount_minor bigint,unallocated_minor bigint,status text,reference text);
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY test_payment_read ON public.supplier_payments FOR SELECT TO authenticated USING(public.has_company_permission(company_id,'purchases.view'));
GRANT SELECT ON public.supplier_payments TO authenticated;
INSERT INTO public.supplier_payments(company_id,contact_id,payment_date,currency_code,amount_minor,unallocated_minor,status,reference)
SELECT '10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',date '2026-01-01'+i,'JPY',1250,100,
 CASE WHEN i=2 THEN 'void' ELSE 'paid' END, CASE WHEN i=1 THEN 'old_10%' ELSE 'ref-'||i END FROM generate_series(1,106) i;
ALTER TABLE public.supplier_payments ADD COLUMN posted_journal_id uuid DEFAULT gen_random_uuid(), ADD COLUMN updated_at timestamptz;
CREATE TABLE public.supplier_payment_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid,payment_id uuid,bill_id uuid,amount_minor bigint);
INSERT INTO public.test_permissions VALUES('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','purchases.payment');
ALTER TABLE public.supplier_payment_allocations ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON public.supplier_payments,public.supplier_payment_allocations TO authenticated;
CREATE POLICY fixture_payment_write ON public.supplier_payments FOR ALL TO authenticated USING(public.has_company_permission(company_id,'purchases.payment'));
CREATE POLICY fixture_alloc_write ON public.supplier_payment_allocations FOR ALL TO authenticated USING(public.has_company_permission(company_id,'purchases.payment'));
