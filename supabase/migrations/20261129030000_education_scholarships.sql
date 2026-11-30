-- Education fee assistance is applied to canonical Sales invoice drafts. Education never posts
-- journals; the existing Sales/AR authorisation and accounting flow remains authoritative.
CREATE TABLE public.education_scholarship_awards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  discount_bps INTEGER NOT NULL CHECK (discount_bps BETWEEN 1 AND 10000),
  annual_cap_minor BIGINT CHECK (annual_cap_minor IS NULL OR annual_cap_minor > 0),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'suspended', 'cancelled')),
  requested_by UUID NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, student_id)
    REFERENCES public.education_students(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  CHECK ((status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

CREATE UNIQUE INDEX education_scholarship_one_open_award_uidx
  ON public.education_scholarship_awards(company_id, student_id, academic_year_id)
  WHERE status <> 'cancelled';
CREATE INDEX education_scholarship_awards_year_idx
  ON public.education_scholarship_awards(company_id, academic_year_id, status);

CREATE TABLE public.education_scholarship_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  award_id UUID NOT NULL,
  fee_invoice_id UUID NOT NULL,
  sales_invoice_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  discount_minor BIGINT NOT NULL CHECK (discount_minor > 0),
  subtotal_before_minor BIGINT NOT NULL CHECK (subtotal_before_minor >= discount_minor),
  subtotal_after_minor BIGINT NOT NULL CHECK (subtotal_after_minor >= 0),
  applied_by UUID NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, fee_invoice_id),
  FOREIGN KEY (company_id, award_id)
    REFERENCES public.education_scholarship_awards(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, fee_invoice_id)
    REFERENCES public.education_fee_invoices(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, sales_invoice_id)
    REFERENCES public.sales_invoices(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT
);

ALTER TABLE public.education_scholarship_awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_scholarship_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_scholarship_awards,
  public.education_scholarship_applications FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_scholarship_workspace(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _result JSONB;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.view');
  PERFORM public.education_require(_company_id, 'education.students.view');
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'student_id', a.student_id, 'student_number', s.student_number,
    'student_name', concat_ws(' ', s.first_name, s.last_name),
    'academic_year_id', a.academic_year_id, 'academic_year', y.name,
    'name', a.name, 'discount_bps', a.discount_bps, 'annual_cap_minor', a.annual_cap_minor,
    'used_minor', COALESCE(used.amount, 0), 'reason', a.reason, 'status', a.status,
    'requested_by', a.requested_by, 'reviewed_by', a.reviewed_by,
    'requested_at', a.requested_at, 'reviewed_at', a.reviewed_at
  ) ORDER BY a.requested_at DESC), '[]'::JSONB)
  INTO _result
  FROM public.education_scholarship_awards a
  JOIN public.education_students s ON s.company_id = a.company_id AND s.id = a.student_id
  JOIN public.education_academic_years y ON y.company_id = a.company_id AND y.id = a.academic_year_id
  LEFT JOIN LATERAL (
    SELECT sum(ap.discount_minor) AS amount
    FROM public.education_scholarship_applications ap
    JOIN public.sales_invoices si ON si.company_id = ap.company_id AND si.id = ap.sales_invoice_id
      AND si.status <> 'void'
    WHERE ap.company_id = a.company_id AND ap.award_id = a.id
  ) used ON true
  WHERE a.company_id = _company_id;
  RETURN jsonb_build_object('awards', _result);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_student_scholarship_history(
  _company_id UUID, _student_id UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _awards JSONB;
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.view');
  PERFORM public.education_require(_company_id, 'education.fees.view');
  IF NOT EXISTS (SELECT 1 FROM public.education_students s
    WHERE s.company_id = _company_id AND s.id = _student_id) THEN
    RAISE EXCEPTION 'Student not found in this organisation';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'academic_year_id', a.academic_year_id, 'academic_year', y.name,
    'name', a.name, 'discount_bps', a.discount_bps, 'annual_cap_minor', a.annual_cap_minor,
    'used_minor', COALESCE(used.amount, 0), 'reason', a.reason, 'status', a.status,
    'requested_at', a.requested_at, 'reviewed_at', a.reviewed_at,
    'applications', COALESCE(applications.rows, '[]'::JSONB)
  ) ORDER BY a.requested_at DESC), '[]'::JSONB)
  INTO _awards
  FROM public.education_scholarship_awards a
  JOIN public.education_academic_years y ON y.company_id = a.company_id AND y.id = a.academic_year_id
  LEFT JOIN LATERAL (
    SELECT sum(ap.discount_minor) AS amount
    FROM public.education_scholarship_applications ap
    JOIN public.sales_invoices si ON si.company_id = ap.company_id AND si.id = ap.sales_invoice_id
      AND si.status <> 'void'
    WHERE ap.company_id = a.company_id AND ap.award_id = a.id
  ) used ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'sales_invoice_id', ap.sales_invoice_id, 'invoice_number', si.invoice_number,
      'invoice_date', si.invoice_date, 'invoice_status', si.status,
      'discount_minor', ap.discount_minor, 'subtotal_before_minor', ap.subtotal_before_minor,
      'subtotal_after_minor', ap.subtotal_after_minor, 'applied_at', ap.applied_at
    ) ORDER BY ap.applied_at DESC) AS rows
    FROM public.education_scholarship_applications ap
    JOIN public.sales_invoices si ON si.company_id = ap.company_id AND si.id = ap.sales_invoice_id
    WHERE ap.company_id = a.company_id AND ap.award_id = a.id
  ) applications ON true
  WHERE a.company_id = _company_id AND a.student_id = _student_id;
  RETURN jsonb_build_object('awards', _awards);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_request_scholarship_award(
  _company_id UUID, _payload JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _student UUID := NULLIF(_payload->>'student_id', '')::UUID;
  _year UUID := NULLIF(_payload->>'academic_year_id', '')::UUID;
  _name TEXT := left(btrim(COALESCE(_payload->>'name', '')), 120);
  _reason TEXT := left(btrim(COALESCE(_payload->>'reason', '')), 1000);
  _bps INTEGER := NULLIF(_payload->>'discount_bps', '')::INTEGER;
  _cap BIGINT := NULLIF(_payload->>'annual_cap_minor', '')::BIGINT;
  _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  PERFORM public.education_require(_company_id, 'education.students.view');
  IF _student IS NULL OR _year IS NULL OR length(_name) < 2 OR length(_reason) < 3
    OR _bps IS NULL OR _bps NOT BETWEEN 1 AND 10000 OR (_cap IS NOT NULL AND _cap <= 0) THEN
    RAISE EXCEPTION 'Enter a student, year, reason, valid scholarship name and discount';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.education_enrolments e
    WHERE e.company_id = _company_id AND e.student_id = _student
      AND e.academic_year_id = _year AND e.status = 'active'
  ) THEN RAISE EXCEPTION 'Scholarship student must have an enrolment in that academic year'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_academic_years y
    WHERE y.company_id = _company_id AND y.id = _year AND y.status = 'active') THEN
    RAISE EXCEPTION 'Scholarship requests require an active academic year';
  END IF;
  INSERT INTO public.education_scholarship_awards(company_id, student_id, academic_year_id,
    name, discount_bps, annual_cap_minor, reason, requested_by)
  VALUES (_company_id, _student, _year, _name, _bps, _cap, _reason, auth.uid())
  RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'scholarship.requested', 'scholarship_award', _id,
    jsonb_build_object('student_id', _student, 'academic_year_id', _year,
      'discount_bps', _bps, 'annual_cap_minor', _cap));
  RETURN jsonb_build_object('id', _id, 'status', 'pending');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_scholarship_status(
  _company_id UUID, _award_id UUID, _status TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _award public.education_scholarship_awards;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  IF _status NOT IN ('approved', 'suspended', 'cancelled') THEN RAISE EXCEPTION 'Invalid scholarship action'; END IF;
  SELECT * INTO _award FROM public.education_scholarship_awards
    WHERE company_id = _company_id AND id = _award_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scholarship award not found'; END IF;
  IF _award.requested_by = auth.uid() THEN RAISE EXCEPTION 'A different authorised reviewer must review this scholarship'; END IF;
  IF NOT ((_award.status = 'pending' AND _status IN ('approved', 'cancelled'))
    OR (_award.status = 'approved' AND _status IN ('suspended', 'cancelled'))
    OR (_award.status = 'suspended' AND _status IN ('approved', 'cancelled'))) THEN
    RAISE EXCEPTION 'That scholarship status transition is not allowed';
  END IF;
  UPDATE public.education_scholarship_awards
    SET status = _status, reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
    WHERE company_id = _company_id AND id = _award_id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'scholarship.' || _status, 'scholarship_award', _award_id,
    jsonb_build_object('previous_status', _award.status));
  RETURN jsonb_build_object('id', _award_id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_apply_scholarship_to_fee_invoice()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _award public.education_scholarship_awards;
  _invoice public.sales_invoices;
  _student UUID;
  _year UUID;
  _before BIGINT;
  _wanted BIGINT;
  _used BIGINT;
  _discount BIGINT;
  _lines JSONB;
  _saved JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(NEW.company_id)
    OR NOT public.has_company_permission(NEW.company_id, 'education.fees.manage')
    OR NOT public.has_company_permission(NEW.company_id, 'sales.draft') THEN
    RAISE EXCEPTION 'Scholarship application requires fee and Sales draft permissions';
  END IF;
  SELECT e.student_id, e.academic_year_id INTO _student, _year
  FROM public.education_enrolments e
  WHERE e.company_id = NEW.company_id AND e.id = NEW.enrolment_id;
  IF _student IS NULL THEN RAISE EXCEPTION 'Education enrolment missing for fee invoice'; END IF;
  SELECT * INTO _award FROM public.education_scholarship_awards a
  WHERE a.company_id = NEW.company_id AND a.student_id = _student
    AND a.academic_year_id = _year AND a.status = 'approved'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO _invoice FROM public.sales_invoices si
  WHERE si.company_id = NEW.company_id AND si.id = NEW.sales_invoice_id FOR UPDATE;
  IF NOT FOUND OR _invoice.status <> 'draft' THEN RAISE EXCEPTION 'Only a new Sales draft can receive a scholarship'; END IF;
  SELECT COALESCE(sum(l.net_minor), 0) INTO _before
  FROM public.sales_invoice_lines l
  WHERE l.company_id = NEW.company_id AND l.invoice_id = NEW.sales_invoice_id;
  SELECT COALESCE(sum(ap.discount_minor), 0) INTO _used
  FROM public.education_scholarship_applications ap
  JOIN public.sales_invoices si ON si.company_id = ap.company_id AND si.id = ap.sales_invoice_id
    AND si.status <> 'void'
  WHERE ap.company_id = NEW.company_id AND ap.award_id = _award.id;
  _wanted := COALESCE((SELECT sum(round(l.net_minor::NUMERIC * _award.discount_bps / 10000)::BIGINT)
    FROM public.sales_invoice_lines l
    WHERE l.company_id = NEW.company_id AND l.invoice_id = NEW.sales_invoice_id), 0);
  IF _award.annual_cap_minor IS NOT NULL THEN
    _wanted := least(_wanted, greatest(0, _award.annual_cap_minor - _used));
  END IF;
  _discount := _wanted;
  IF _discount <= 0 OR _before <= 0 THEN RETURN NEW; END IF;

  WITH raw AS (
    SELECT l.*, round(l.net_minor::NUMERIC * _award.discount_bps / 10000)::BIGINT AS requested_discount,
      row_number() OVER (ORDER BY l.line_order, l.id) AS rn,
      sum(round(l.net_minor::NUMERIC * _award.discount_bps / 10000)::BIGINT) OVER () AS requested_total
    FROM public.sales_invoice_lines l
    WHERE l.company_id = NEW.company_id AND l.invoice_id = NEW.sales_invoice_id
  ), allocated AS (
    SELECT raw.*,
      least(requested_discount, greatest(0, _discount - COALESCE(sum(requested_discount)
        OVER (ORDER BY rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))) AS applied_discount
    FROM raw
  )
  SELECT jsonb_agg(jsonb_build_object(
    'description', description, 'account_id', account_id, 'quantity', quantity,
    'unit_price_minor', unit_price_minor, 'discount_minor', discount_minor + applied_discount,
    'tax_rate_bps', tax_rate_bps, 'tax_code_id', tax_code_id,
    'net_minor', net_minor - applied_discount,
    'tax_minor', round((net_minor - applied_discount)::NUMERIC * tax_rate_bps / 10000)::BIGINT,
    'gross_minor', (net_minor - applied_discount)
      + round((net_minor - applied_discount)::NUMERIC * tax_rate_bps / 10000)::BIGINT
  ) ORDER BY line_order)
  INTO _lines FROM allocated;

  _saved := public.save_sales_document_draft(jsonb_build_object(
    'kind', 'invoice', 'id', NEW.sales_invoice_id, 'company_id', NEW.company_id,
    'contact_id', _invoice.contact_id, 'doc_date', _invoice.invoice_date,
    'due_date', _invoice.due_date, 'currency_code', _invoice.currency_code,
    'fx_rate_to_base', _invoice.fx_rate_to_base, 'memo', _invoice.memo, 'lines', _lines
  ));
  INSERT INTO public.education_scholarship_applications(company_id, award_id, fee_invoice_id,
    sales_invoice_id, academic_year_id, discount_minor, subtotal_before_minor,
    subtotal_after_minor, applied_by)
  VALUES (NEW.company_id, _award.id, NEW.id, NEW.sales_invoice_id, _year, _discount,
    _before, _before - _discount, auth.uid());
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (NEW.company_id, 'scholarship.applied', 'sales_invoice', NEW.sales_invoice_id,
    jsonb_build_object('award_id', _award.id, 'discount_minor', _discount,
      'subtotal_before_minor', _before, 'subtotal_after_minor', _before - _discount));
  RETURN NEW;
END;
$$;

CREATE TRIGGER education_fee_invoice_apply_scholarship
  AFTER INSERT ON public.education_fee_invoices
  FOR EACH ROW EXECUTE FUNCTION public.education_apply_scholarship_to_fee_invoice();

REVOKE ALL ON FUNCTION public.education_scholarship_workspace(UUID),
  public.education_student_scholarship_history(UUID, UUID),
  public.education_request_scholarship_award(UUID, JSONB),
  public.education_set_scholarship_status(UUID, UUID, TEXT),
  public.education_apply_scholarship_to_fee_invoice() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_scholarship_workspace(UUID),
  public.education_student_scholarship_history(UUID, UUID),
  public.education_request_scholarship_award(UUID, JSONB),
  public.education_set_scholarship_status(UUID, UUID, TEXT) TO authenticated;

COMMENT ON TABLE public.education_scholarship_awards IS
  'Reviewed percentage scholarships/concessions, applied only to future fee invoice drafts through the canonical Sales draft RPC.';
COMMENT ON TABLE public.education_scholarship_applications IS
  'Immutable audit of fee invoice scholarship discounts; voided Sales drafts release annual cap usage.';
