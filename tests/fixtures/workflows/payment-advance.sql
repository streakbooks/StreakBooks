ALTER TYPE public.journal_source_type ADD VALUE IF NOT EXISTS 'fx_realised';
CREATE TYPE public.account_type AS ENUM('income','expense');
ALTER TABLE public.supplier_payment_allocations ADD COLUMN allocated_on date;
ALTER TABLE public.supplier_payments ADD COLUMN void_date date, ADD COLUMN void_journal_id uuid, ADD COLUMN void_reason text, ADD COLUMN voided_at timestamptz;
CREATE TABLE public.money_document_credit_uses(document_id uuid,source_kind text,source_id uuid);
CREATE TABLE public.money_documents(id uuid,status text);
INSERT INTO public.accounting_periods(company_id,start_date,end_date,status)
SELECT '10000000-0000-4000-8000-000000000001',current_date,current_date,'open'
WHERE NOT EXISTS(SELECT FROM public.accounting_periods WHERE current_date BETWEEN start_date AND end_date);
