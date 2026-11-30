-- Minimal local contract for the education fixture. It is deliberately not a production Sales
-- implementation; production calls public.save_sales_document_draft from the existing Sales/AR RPC.
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS is_control BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_company_id_id_education_fixture_uidx
  ON public.contacts(company_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_company_id_id_education_fixture_uidx
  ON public.accounts(company_id, id);

CREATE TABLE public.tax_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (company_id, id)
);
CREATE TABLE public.tax_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tax_rate_id UUID NOT NULL REFERENCES public.tax_rates(id) ON DELETE RESTRICT,
  applies_to TEXT NOT NULL DEFAULT 'sales',
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (company_id, id),
  UNIQUE (company_id, code)
);

CREATE TABLE public.sales_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE RESTRICT,
  invoice_number TEXT,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  currency_code CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  subtotal_minor BIGINT NOT NULL DEFAULT 0,
  tax_minor BIGINT NOT NULL DEFAULT 0,
  total_minor BIGINT NOT NULL DEFAULT 0,
  amount_paid_minor BIGINT NOT NULL DEFAULT 0,
  amount_credited_minor BIGINT NOT NULL DEFAULT 0,
  memo TEXT,
  fx_rate_to_base NUMERIC NOT NULL DEFAULT 1,
  UNIQUE (company_id, id)
);
CREATE TABLE public.sales_invoice_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  invoice_id UUID NOT NULL,
  line_order INTEGER NOT NULL,
  description TEXT NOT NULL,
  account_id UUID NOT NULL,
  quantity NUMERIC NOT NULL,
  unit_price_minor BIGINT NOT NULL,
  discount_minor BIGINT NOT NULL,
  tax_rate_bps INTEGER NOT NULL,
  net_minor BIGINT NOT NULL,
  tax_minor BIGINT NOT NULL,
  gross_minor BIGINT NOT NULL,
  tax_code_id UUID
);

CREATE OR REPLACE FUNCTION public.save_sales_document_draft(payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _company_id UUID := (payload->>'company_id')::UUID;
  _contact_id UUID := (payload->>'contact_id')::UUID;
  _invoice_id UUID := COALESCE(NULLIF(payload->>'id', '')::UUID, gen_random_uuid());
  _number TEXT := 'INV-FIXTURE-' || substr(gen_random_uuid()::TEXT, 1, 8);
  _line JSONB;
  _line_order INTEGER := 0;
  _subtotal BIGINT := 0;
  _tax BIGINT := 0;
BEGIN
  IF NOT public.is_company_member(_company_id) THEN RAISE EXCEPTION 'You do not have access'; END IF;
  IF NOT public.has_company_permission(_company_id, 'sales.draft') THEN
    RAISE EXCEPTION 'You do not have permission to create or edit sales drafts';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE company_id = _company_id AND id = _contact_id
    AND kind IN ('customer','both') AND is_active AND archived_at IS NULL) THEN
    RAISE EXCEPTION 'Customer not found in this organisation';
  END IF;
  IF payload ? 'id' THEN
    SELECT invoice_number INTO _number FROM public.sales_invoices
    WHERE company_id = _company_id AND id = _invoice_id AND status = 'draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only an existing draft fixture invoice can be edited'; END IF;
    DELETE FROM public.sales_invoice_lines WHERE company_id = _company_id AND invoice_id = _invoice_id;
  END IF;
  FOR _line IN SELECT value FROM jsonb_array_elements(payload->'lines') LOOP
    _line_order := _line_order + 1;
    _subtotal := _subtotal + (_line->>'net_minor')::BIGINT;
    _tax := _tax + (_line->>'tax_minor')::BIGINT;
    INSERT INTO public.sales_invoice_lines(company_id, invoice_id, line_order, description, account_id,
      quantity, unit_price_minor, discount_minor, tax_rate_bps, net_minor, tax_minor, gross_minor, tax_code_id)
    VALUES (_company_id, _invoice_id, _line_order, _line->>'description', (_line->>'account_id')::UUID,
      (_line->>'quantity')::NUMERIC, (_line->>'unit_price_minor')::BIGINT,
      (_line->>'discount_minor')::BIGINT, (_line->>'tax_rate_bps')::INTEGER,
      (_line->>'net_minor')::BIGINT, (_line->>'tax_minor')::BIGINT,
      (_line->>'gross_minor')::BIGINT, NULLIF(_line->>'tax_code_id','')::UUID);
  END LOOP;
  IF payload ? 'id' THEN
    UPDATE public.sales_invoices SET contact_id = _contact_id, invoice_date = (payload->>'doc_date')::DATE,
      due_date = (payload->>'due_date')::DATE, currency_code = payload->>'currency_code',
      fx_rate_to_base = COALESCE((payload->>'fx_rate_to_base')::NUMERIC, 1),
      subtotal_minor = _subtotal, tax_minor = _tax, total_minor = _subtotal + _tax,
      memo = payload->>'memo'
    WHERE company_id = _company_id AND id = _invoice_id;
  ELSE
    INSERT INTO public.sales_invoices(company_id, id, contact_id, invoice_number, invoice_date, due_date,
      currency_code, status, subtotal_minor, tax_minor, total_minor, memo)
    VALUES (_company_id, _invoice_id, _contact_id, _number, (payload->>'doc_date')::DATE,
      (payload->>'due_date')::DATE, payload->>'currency_code', 'draft', _subtotal, _tax, _subtotal + _tax,
      payload->>'memo');
  END IF;
  RETURN jsonb_build_object('id', _invoice_id, 'number', _number, 'status', 'draft');
END;
$$;

CREATE OR REPLACE FUNCTION public.test_education_sales_invoice(_company_id UUID, _invoice_id UUID)
RETURNS JSONB LANGUAGE SQL SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'invoice', (SELECT to_jsonb(si) FROM public.sales_invoices si
      WHERE si.company_id = _company_id AND si.id = _invoice_id),
    'lines', COALESCE((SELECT jsonb_agg(to_jsonb(line) ORDER BY line.line_order)
      FROM public.sales_invoice_lines line
      WHERE line.company_id = _company_id AND line.invoice_id = _invoice_id), '[]'::JSONB)
  )
$$;
