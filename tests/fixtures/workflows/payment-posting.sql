ALTER TYPE public.journal_source_type ADD VALUE IF NOT EXISTS 'supplier_payment';
ALTER TABLE public.accounts ADD COLUMN is_control boolean DEFAULT false,ADD COLUMN account_kind text,ADD COLUMN subtype text,
 ADD COLUMN is_payment_enabled boolean DEFAULT false,ADD COLUMN name text,ADD COLUMN created_at timestamptz DEFAULT now();
CREATE TABLE public.bank_accounts(company_id uuid,gl_account_id uuid,is_active boolean);
INSERT INTO public.accounts(id,company_id,code,account_type,system_key) VALUES
 ('20000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000001','1000','asset','bank');
ALTER TABLE public.supplier_payments ADD COLUMN bank_account_id uuid,ADD COLUMN memo text,ADD COLUMN created_by uuid,
 ADD COLUMN fx_rate_to_base numeric,ADD COLUMN realised_fx_minor bigint,ADD COLUMN idempotency_key text,ADD COLUMN batch_key text;
CREATE UNIQUE INDEX fixture_payment_key ON public.supplier_payments(company_id,idempotency_key);
INSERT INTO public.purchase_bills(id,company_id,contact_id,bill_date,due_date,currency_code,status,total_minor,created_by)
 VALUES('80000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
 '2026-11-05','2026-11-30','GBP','authorised',480000,'00000000-0000-4000-8000-000000000001');
