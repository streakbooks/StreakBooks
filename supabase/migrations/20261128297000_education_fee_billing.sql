-- Education fee schedules and invoice drafts connected to the canonical Sales/AR ledger.
-- The fee workflow never writes journals directly. Sales owns invoice authorisation, posting,
-- receipts, allocations, credits and reversals.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.role_permissions (role, permission)
SELECT role::public.company_role, permission
FROM (VALUES ('owner'), ('admin')) AS roles(role)
CROSS JOIN (VALUES ('education.fees.view'), ('education.fees.manage')) AS permissions(permission)
ON CONFLICT DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_company_id_id_education_fees_uidx
  ON public.contacts (company_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_company_id_id_education_fees_uidx
  ON public.accounts (company_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS tax_codes_company_id_id_education_fees_uidx
  ON public.tax_codes (company_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS sales_invoices_company_id_id_education_fees_uidx
  ON public.sales_invoices (company_id, id);

CREATE TABLE public.education_student_billing_profiles (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  billing_contact_id UUID NOT NULL,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, student_id),
  FOREIGN KEY (company_id, student_id)
    REFERENCES public.education_students(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, billing_contact_id)
    REFERENCES public.contacts(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.education_fee_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  revenue_account_id UUID NOT NULL,
  tax_code_id UUID,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, code),
  FOREIGN KEY (company_id, revenue_account_id)
    REFERENCES public.accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, tax_code_id)
    REFERENCES public.tax_codes(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 120)
);

CREATE TABLE public.education_fee_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL,
  campus_id UUID NOT NULL,
  class_section_id UUID,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  currency_code CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, academic_year_id, code),
  FOREIGN KEY (company_id, academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, campus_id)
    REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 160),
  CHECK (currency_code ~ '^[A-Z]{3}$')
);

CREATE TABLE public.education_fee_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  fee_plan_id UUID NOT NULL,
  installment_number INTEGER NOT NULL CHECK (installment_number BETWEEN 1 AND 120),
  name TEXT NOT NULL,
  due_date DATE NOT NULL,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, fee_plan_id, installment_number),
  FOREIGN KEY (company_id, fee_plan_id)
    REFERENCES public.education_fee_plans(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(name)) BETWEEN 1 AND 120)
);

CREATE TABLE public.education_fee_installment_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  installment_id UUID NOT NULL,
  line_order INTEGER NOT NULL CHECK (line_order BETWEEN 1 AND 200),
  fee_item_id UUID NOT NULL,
  description TEXT NOT NULL,
  revenue_account_id UUID NOT NULL,
  tax_code_id UUID,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, installment_id, line_order),
  UNIQUE (company_id, installment_id, fee_item_id),
  FOREIGN KEY (company_id, installment_id)
    REFERENCES public.education_fee_installments(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, fee_item_id)
    REFERENCES public.education_fee_items(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, revenue_account_id)
    REFERENCES public.accounts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, tax_code_id)
    REFERENCES public.tax_codes(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(description)) BETWEEN 1 AND 240)
);

CREATE TABLE public.education_fee_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  enrolment_id UUID NOT NULL,
  installment_id UUID NOT NULL,
  billing_contact_id UUID NOT NULL,
  sales_invoice_id UUID NOT NULL,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, enrolment_id, installment_id),
  UNIQUE (company_id, sales_invoice_id),
  FOREIGN KEY (company_id, enrolment_id)
    REFERENCES public.education_enrolments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, installment_id)
    REFERENCES public.education_fee_installments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, billing_contact_id)
    REFERENCES public.contacts(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, sales_invoice_id)
    REFERENCES public.sales_invoices(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX education_fee_plans_scope_idx
  ON public.education_fee_plans(company_id, academic_year_id, campus_id, class_section_id, status);
CREATE INDEX education_fee_installments_due_idx
  ON public.education_fee_installments(company_id, fee_plan_id, due_date);
CREATE INDEX education_fee_invoices_enrolment_idx
  ON public.education_fee_invoices(company_id, enrolment_id, created_at DESC);

ALTER TABLE public.education_student_billing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_fee_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_fee_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_fee_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_fee_installment_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_fee_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_student_billing_profiles, public.education_fee_items,
  public.education_fee_plans, public.education_fee_installments,
  public.education_fee_installment_lines, public.education_fee_invoices
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_fee_workspace(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.view');
  PERFORM public.education_require(_company_id, 'education.students.view');
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'code', i.code, 'name', i.name, 'revenue_account_id', i.revenue_account_id,
        'revenue_account_code', a.code, 'revenue_account_name', a.name, 'tax_code_id', i.tax_code_id,
        'tax_code', tc.code, 'status', i.status
      ) ORDER BY i.code)
      FROM public.education_fee_items i
      JOIN public.accounts a ON a.company_id = i.company_id AND a.id = i.revenue_account_id
      LEFT JOIN public.tax_codes tc ON tc.company_id = i.company_id AND tc.id = i.tax_code_id
      WHERE i.company_id = _company_id
    ), '[]'::JSONB),
    'plans', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'academic_year_id', p.academic_year_id, 'campus_id', p.campus_id,
        'class_section_id', p.class_section_id, 'code', p.code, 'name', p.name,
        'currency_code', p.currency_code, 'status', p.status,
        'installments', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', n.id, 'installment_number', n.installment_number, 'name', n.name,
            'due_date', n.due_date,
            'lines', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id', l.id, 'fee_item_id', l.fee_item_id, 'description', l.description,
                'revenue_account_id', l.revenue_account_id, 'tax_code_id', l.tax_code_id,
                'amount_minor', l.amount_minor
              ) ORDER BY l.line_order)
              FROM public.education_fee_installment_lines l
              WHERE l.company_id = n.company_id AND l.installment_id = n.id
            ), '[]'::JSONB),
            'invoices', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id', f.id, 'enrolment_id', f.enrolment_id, 'student_id', e.student_id,
                'student_number', s.student_number, 'student_name', s.first_name || ' ' || s.last_name,
                'sales_invoice_id', f.sales_invoice_id, 'invoice_number', si.invoice_number,
                'invoice_status', si.status, 'currency_code', si.currency_code,
                'total_minor', si.total_minor, 'amount_paid_minor', si.amount_paid_minor,
                'amount_credited_minor', si.amount_credited_minor, 'due_date', si.due_date
              ) ORDER BY s.last_name, s.first_name)
              FROM public.education_fee_invoices f
              JOIN public.education_enrolments e ON e.company_id = f.company_id AND e.id = f.enrolment_id
              JOIN public.education_students s ON s.company_id = e.company_id AND s.id = e.student_id
              JOIN public.sales_invoices si ON si.company_id = f.company_id AND si.id = f.sales_invoice_id
              WHERE f.company_id = n.company_id AND f.installment_id = n.id
            ), '[]'::JSONB)
          ) ORDER BY n.installment_number)
          FROM public.education_fee_installments n
          WHERE n.company_id = p.company_id AND n.fee_plan_id = p.id
        ), '[]'::JSONB)
      ) ORDER BY p.academic_year_id DESC, p.code)
      FROM public.education_fee_plans p WHERE p.company_id = _company_id
    ), '[]'::JSONB),
    'billing_students', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'enrolment_id', e.id, 'student_id', s.id, 'student_number', s.student_number,
        'student_name', s.first_name || ' ' || s.last_name, 'academic_year_id', e.academic_year_id,
        'campus_id', e.campus_id, 'class_section_id', e.class_section_id,
        'class_name', c.name, 'billing_contact_id', b.billing_contact_id,
        'billing_contact_name', contact.name
      ) ORDER BY s.last_name, s.first_name)
      FROM public.education_enrolments e
      JOIN public.education_students s ON s.company_id = e.company_id AND s.id = e.student_id
      LEFT JOIN public.education_class_sections c
        ON c.company_id = e.company_id AND c.id = e.class_section_id
      LEFT JOIN public.education_student_billing_profiles b
        ON b.company_id = e.company_id AND b.student_id = s.id
      LEFT JOIN public.contacts contact
        ON contact.company_id = b.company_id AND contact.id = b.billing_contact_id
      WHERE e.company_id = _company_id AND e.status = 'active'
    ), '[]'::JSONB)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_student_billing_contact(
  _company_id UUID, _payload JSONB
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _student_id UUID := NULLIF(_payload->>'student_id','')::UUID;
  _contact_id UUID := NULLIF(_payload->>'billing_contact_id','')::UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  PERFORM public.education_require(_company_id, 'education.students.view');
  IF _student_id IS NULL OR _contact_id IS NULL THEN RAISE EXCEPTION 'Choose a student and billing customer'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_students WHERE company_id = _company_id AND id = _student_id) THEN
    RAISE EXCEPTION 'Student not found in this organisation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.contacts
    WHERE company_id = _company_id AND id = _contact_id AND is_active
      AND kind::text IN ('customer','both') AND archived_at IS NULL
  ) THEN RAISE EXCEPTION 'Choose an active customer from this organisation'; END IF;
  INSERT INTO public.education_student_billing_profiles(company_id, student_id, billing_contact_id, created_by, updated_by)
  VALUES (_company_id, _student_id, _contact_id, auth.uid(), auth.uid())
  ON CONFLICT (company_id, student_id) DO UPDATE
    SET billing_contact_id = EXCLUDED.billing_contact_id, updated_by = auth.uid(), updated_at = now();
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'billing_contact.assigned', 'student_billing_profile', _student_id,
    jsonb_build_object('billing_contact_id', _contact_id));
  RETURN jsonb_build_object('id', _student_id, 'status', 'saved');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_fee_item(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _id UUID := NULLIF(_payload->>'id','')::UUID;
  _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _account_id UUID := NULLIF(_payload->>'revenue_account_id','')::UUID;
  _tax_code_id UUID := NULLIF(_payload->>'tax_code_id','')::UUID;
  _status TEXT := COALESCE(NULLIF(_payload->>'status',''),'active');
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  IF _code !~ '^[A-Z0-9][A-Z0-9_-]{0,23}$' OR length(_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Enter a fee code and name';
  END IF;
  IF _status NOT IN ('active','archived') THEN RAISE EXCEPTION 'Choose a valid fee item status'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts a WHERE a.company_id = _company_id AND a.id = _account_id
      AND a.is_active AND a.archived_at IS NULL AND a.is_postable AND NOT a.is_control
      AND a.account_type::text IN ('income','revenue')
  ) THEN RAISE EXCEPTION 'Choose an active postable income account from this organisation'; END IF;
  IF _tax_code_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tax_codes t WHERE t.company_id = _company_id AND t.id = _tax_code_id
      AND t.is_active AND t.applies_to IN ('sales','both')
  ) THEN RAISE EXCEPTION 'Choose an active sales tax code from this organisation'; END IF;

  IF _id IS NULL THEN
    INSERT INTO public.education_fee_items(company_id, code, name, revenue_account_id, tax_code_id, status, created_by, updated_by)
    VALUES (_company_id, _code, _name, _account_id, _tax_code_id, _status, auth.uid(), auth.uid())
    RETURNING id INTO _id;
  ELSE
    UPDATE public.education_fee_items SET code = _code, name = _name, revenue_account_id = _account_id,
      tax_code_id = _tax_code_id, status = _status, updated_by = auth.uid(), updated_at = now()
    WHERE company_id = _company_id AND id = _id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Fee item not found'; END IF;
  END IF;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'fee_item.saved', 'fee_item', _id,
    jsonb_build_object('code', _code, 'status', _status));
  RETURN jsonb_build_object('id', _id, 'status', 'saved');
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Fee item code already exists';
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_fee_plan(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _id UUID := NULLIF(_payload->>'id','')::UUID;
  _year_id UUID := NULLIF(_payload->>'academic_year_id','')::UUID;
  _campus_id UUID := NULLIF(_payload->>'campus_id','')::UUID;
  _class_id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _currency TEXT := upper(COALESCE(NULLIF(_payload->>'currency_code',''),
  (SELECT base_currency FROM public.companies WHERE id = _company_id)));
  _base_currency TEXT;
  _status TEXT := COALESCE(NULLIF(_payload->>'status',''),'draft');
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  IF _year_id IS NULL OR _campus_id IS NULL OR _code !~ '^[A-Z0-9][A-Z0-9_-]{0,23}$'
    OR length(_name) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Complete the fee plan details'; END IF;
  IF _currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Choose a valid three-letter currency code'; END IF;
  SELECT upper(base_currency) INTO _base_currency FROM public.companies WHERE id = _company_id;
  IF _currency <> _base_currency THEN RAISE EXCEPTION 'Fee plans must use the organisation base currency'; END IF;
  IF _status <> 'draft' THEN RAISE EXCEPTION 'Fee plans must be created or edited as drafts'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_academic_years y
      WHERE y.company_id = _company_id AND y.id = _year_id AND y.status IN ('draft','active')) THEN
    RAISE EXCEPTION 'Choose an open academic year in this organisation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_campuses c
      WHERE c.company_id = _company_id AND c.id = _campus_id AND c.status = 'active') THEN
    RAISE EXCEPTION 'Choose an active campus in this organisation';
  END IF;
  IF _class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.education_class_sections c
      WHERE c.company_id = _company_id AND c.id = _class_id AND c.campus_id = _campus_id
        AND c.academic_year_id = _year_id) THEN RAISE EXCEPTION 'Class section does not match this plan'; END IF;
  IF _id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.education_fee_invoices f
    JOIN public.education_fee_installments i ON i.company_id = f.company_id AND i.id = f.installment_id
    WHERE f.company_id = _company_id AND i.fee_plan_id = _id
  ) THEN RAISE EXCEPTION 'A plan with generated invoices cannot be changed'; END IF;

  IF _id IS NULL THEN
    INSERT INTO public.education_fee_plans(company_id, academic_year_id, campus_id, class_section_id,
      code, name, currency_code, status, created_by, updated_by)
    VALUES (_company_id, _year_id, _campus_id, _class_id, _code, _name, _currency, _status, auth.uid(), auth.uid())
    RETURNING id INTO _id;
  ELSE
    UPDATE public.education_fee_plans SET academic_year_id = _year_id, campus_id = _campus_id,
      class_section_id = _class_id, code = _code, name = _name, currency_code = _currency,
      status = _status, updated_by = auth.uid(), updated_at = now()
    WHERE company_id = _company_id AND id = _id AND status = 'draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'Fee plan not found'; END IF;
  END IF;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'fee_plan.saved', 'fee_plan', _id, jsonb_build_object('code', _code, 'status', _status));
  RETURN jsonb_build_object('id', _id, 'status', 'saved');
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Fee plan code already exists for this academic year';
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_fee_installment(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _id UUID := NULLIF(_payload->>'id','')::UUID;
  _plan_id UUID := NULLIF(_payload->>'fee_plan_id','')::UUID;
  _number INTEGER := NULLIF(_payload->>'installment_number','')::INTEGER;
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _due_date DATE := NULLIF(_payload->>'due_date','')::DATE;
  _lines JSONB := _payload->'lines';
  _year public.education_academic_years;
  _plan public.education_fee_plans;
  _line JSONB;
  _item RECORD;
  _count INTEGER := 0;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  IF _plan_id IS NULL OR _number IS NULL OR _due_date IS NULL OR length(_name) NOT BETWEEN 1 AND 120
    OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Enter an installment name, number, due date and at least one fee line';
  END IF;
  IF jsonb_array_length(_lines) > 100 THEN RAISE EXCEPTION 'An installment can contain at most 100 fee lines'; END IF;
  SELECT * INTO _plan FROM public.education_fee_plans WHERE company_id = _company_id AND id = _plan_id FOR UPDATE;
  IF NOT FOUND OR _plan.status <> 'draft' THEN RAISE EXCEPTION 'Only a draft fee plan can be edited'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _plan.academic_year_id;
  IF _due_date < _year.starts_on OR _due_date > _year.ends_on THEN
    RAISE EXCEPTION 'Installment due date must be within the academic year';
  END IF;
  IF _id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.education_fee_invoices WHERE company_id = _company_id AND installment_id = _id
  ) THEN RAISE EXCEPTION 'An installment with generated invoices cannot be changed'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_lines) AS line(fee_item_id UUID, amount_minor BIGINT)
    WHERE line.fee_item_id IS NULL OR line.amount_minor IS NULL OR line.amount_minor <= 0
  ) THEN RAISE EXCEPTION 'Every fee line needs an item and a positive amount'; END IF;
  IF (SELECT count(*) FROM jsonb_to_recordset(_lines) AS line(fee_item_id UUID, amount_minor BIGINT))
    <> (SELECT count(DISTINCT fee_item_id) FROM jsonb_to_recordset(_lines) AS line(fee_item_id UUID, amount_minor BIGINT)) THEN
    RAISE EXCEPTION 'A fee item can appear only once per installment';
  END IF;
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    SELECT * INTO _item FROM public.education_fee_items
      WHERE company_id = _company_id AND id = NULLIF(_line->>'fee_item_id','')::UUID AND status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Fee item is unavailable in this organisation'; END IF;
    _count := _count + 1;
  END LOOP;
  IF _id IS NULL THEN
    INSERT INTO public.education_fee_installments(company_id, fee_plan_id, installment_number, name, due_date, created_by, updated_by)
    VALUES (_company_id, _plan_id, _number, _name, _due_date, auth.uid(), auth.uid()) RETURNING id INTO _id;
  ELSE
    UPDATE public.education_fee_installments SET fee_plan_id = _plan_id, installment_number = _number,
      name = _name, due_date = _due_date, updated_by = auth.uid(), updated_at = now()
    WHERE company_id = _company_id AND id = _id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Fee installment not found'; END IF;
    DELETE FROM public.education_fee_installment_lines WHERE company_id = _company_id AND installment_id = _id;
  END IF;
  _count := 0;
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    SELECT * INTO _item FROM public.education_fee_items
      WHERE company_id = _company_id AND id = NULLIF(_line->>'fee_item_id','')::UUID AND status = 'active';
    _count := _count + 1;
    INSERT INTO public.education_fee_installment_lines(company_id, installment_id, line_order, fee_item_id,
      description, revenue_account_id, tax_code_id, amount_minor)
    VALUES (_company_id, _id, _count, _item.id,
      COALESCE(NULLIF(trim(_line->>'description'),''), _item.name), _item.revenue_account_id,
      _item.tax_code_id, (_line->>'amount_minor')::BIGINT);
  END LOOP;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'fee_installment.saved', 'fee_installment', _id,
    jsonb_build_object('fee_plan_id', _plan_id, 'installment_number', _number, 'line_count', _count));
  RETURN jsonb_build_object('id', _id, 'status', 'saved');
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Installment number or fee item already exists';
END;
$$;

CREATE OR REPLACE FUNCTION public.education_activate_fee_plan(_company_id UUID, _plan_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _plan public.education_fee_plans;
  _installment_count INTEGER;
  _year_status TEXT;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  SELECT * INTO _plan FROM public.education_fee_plans
    WHERE company_id = _company_id AND id = _plan_id FOR UPDATE;
  IF NOT FOUND OR _plan.status <> 'draft' THEN RAISE EXCEPTION 'Choose a draft fee plan'; END IF;
  SELECT status INTO _year_status FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _plan.academic_year_id;
  IF _year_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Activate the academic year before activating its fee plan'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_campuses
    WHERE company_id = _company_id AND id = _plan.campus_id AND status = 'active') THEN
    RAISE EXCEPTION 'Activate the campus before activating its fee plan';
  END IF;
  IF _plan.class_section_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _plan.class_section_id AND status = 'active') THEN
    RAISE EXCEPTION 'Activate the class section before activating its fee plan';
  END IF;
  SELECT count(*) INTO _installment_count FROM public.education_fee_installments
    WHERE company_id = _company_id AND fee_plan_id = _plan_id;
  IF _installment_count = 0 OR EXISTS (
    SELECT 1 FROM public.education_fee_installments i
    WHERE i.company_id = _company_id AND i.fee_plan_id = _plan_id
      AND NOT EXISTS (SELECT 1 FROM public.education_fee_installment_lines l
        WHERE l.company_id = i.company_id AND l.installment_id = i.id)
  ) THEN RAISE EXCEPTION 'Add at least one fee line to every installment before activation'; END IF;
  UPDATE public.education_fee_plans SET status = 'active', updated_by = auth.uid(), updated_at = now()
    WHERE company_id = _company_id AND id = _plan_id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'fee_plan.activated', 'fee_plan', _plan_id,
    jsonb_build_object('installment_count', _installment_count));
  RETURN jsonb_build_object('id', _plan_id, 'status', 'active');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_generate_fee_invoice(
  _company_id UUID, _enrolment_id UUID, _installment_id UUID
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _existing public.education_fee_invoices;
  _enrolment public.education_enrolments;
  _student public.education_students;
  _class public.education_class_sections;
  _plan public.education_fee_plans;
  _installment public.education_fee_installments;
  _billing_contact UUID;
  _contact_name TEXT;
  _timezone TEXT;
  _invoice_date DATE;
  _lines JSONB;
  _invoice JSONB;
  _invoice_id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.fees.manage');
  PERFORM public.education_require(_company_id, 'education.students.view');
  PERFORM public.education_require(_company_id, 'sales.draft');
  IF _enrolment_id IS NULL OR _installment_id IS NULL THEN RAISE EXCEPTION 'Choose a student and fee installment'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::TEXT || ':' || _enrolment_id::TEXT || ':' || _installment_id::TEXT, 0));
  SELECT * INTO _existing FROM public.education_fee_invoices
    WHERE company_id = _company_id AND enrolment_id = _enrolment_id AND installment_id = _installment_id;
  IF FOUND THEN
    SELECT jsonb_build_object('id', si.id, 'number', si.invoice_number, 'status', si.status)
      INTO _invoice FROM public.sales_invoices si
      WHERE si.company_id = _company_id AND si.id = _existing.sales_invoice_id;
    RETURN COALESCE(_invoice, jsonb_build_object('id', _existing.sales_invoice_id, 'status', 'existing'))
      || jsonb_build_object('fee_invoice_id', _existing.id, 'replayed', true);
  END IF;
  SELECT * INTO _enrolment FROM public.education_enrolments
    WHERE company_id = _company_id AND id = _enrolment_id AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active student enrolment'; END IF;
  SELECT * INTO _student FROM public.education_students
    WHERE company_id = _company_id AND id = _enrolment.student_id;
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _enrolment.class_section_id;
  IF NOT FOUND OR _class.status <> 'active' THEN RAISE EXCEPTION 'The student must have an active class placement'; END IF;
  SELECT * INTO _installment FROM public.education_fee_installments
    WHERE company_id = _company_id AND id = _installment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fee installment not found'; END IF;
  SELECT * INTO _plan FROM public.education_fee_plans
    WHERE company_id = _company_id AND id = _installment.fee_plan_id;
  IF NOT FOUND OR _plan.status <> 'active' THEN RAISE EXCEPTION 'Fee plan is not active'; END IF;
  IF _enrolment.academic_year_id <> _plan.academic_year_id OR _enrolment.campus_id <> _plan.campus_id
    OR (_plan.class_section_id IS NOT NULL AND _enrolment.class_section_id <> _plan.class_section_id) THEN
    RAISE EXCEPTION 'Fee plan does not apply to this student placement';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_academic_years y
    WHERE y.company_id = _company_id AND y.id = _plan.academic_year_id AND y.status = 'active') THEN
    RAISE EXCEPTION 'Fees can be invoiced only in an active academic year';
  END IF;
  SELECT billing_contact_id INTO _billing_contact FROM public.education_student_billing_profiles
    WHERE company_id = _company_id AND student_id = _student.id;
  IF _billing_contact IS NULL THEN RAISE EXCEPTION 'Assign an accounting customer to this student before invoicing'; END IF;
  SELECT name INTO _contact_name FROM public.contacts
    WHERE company_id = _company_id AND id = _billing_contact AND kind::TEXT IN ('customer','both')
      AND is_active AND archived_at IS NULL;
  IF _contact_name IS NULL THEN RAISE EXCEPTION 'The student billing customer is no longer active'; END IF;
  SELECT timezone INTO _timezone FROM public.education_settings WHERE company_id = _company_id;
  _invoice_date := LEAST(
    (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE,
    _installment.due_date
  );
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'description', l.description, 'account_id', l.revenue_account_id,
      'quantity', 1, 'unit_price_minor', l.amount_minor, 'discount_minor', 0,
      'tax_rate_bps', COALESCE(tax.rate_bps, 0), 'tax_code_id', l.tax_code_id,
      'net_minor', l.amount_minor,
      'tax_minor', round(l.amount_minor::NUMERIC * COALESCE(tax.rate_bps, 0) / 10000)::BIGINT,
      'gross_minor', l.amount_minor + round(l.amount_minor::NUMERIC * COALESCE(tax.rate_bps, 0) / 10000)::BIGINT
    ) ORDER BY l.line_order), '[]'::JSONB)
    INTO _lines
  FROM public.education_fee_installment_lines l
  JOIN public.accounts a ON a.company_id = l.company_id AND a.id = l.revenue_account_id
    AND a.is_active AND a.archived_at IS NULL AND a.is_postable AND NOT a.is_control
    AND a.account_type::TEXT IN ('income','revenue')
  LEFT JOIN LATERAL (
    SELECT r.rate_bps FROM public.tax_codes t
    JOIN public.tax_rates r ON r.company_id = t.company_id AND r.id = t.tax_rate_id
    WHERE t.company_id = l.company_id AND t.id = l.tax_code_id AND t.is_active
      AND t.applies_to IN ('sales','both') AND r.is_active
      AND r.effective_from <= _invoice_date AND (r.effective_to IS NULL OR r.effective_to >= _invoice_date)
  ) tax ON true
  WHERE l.company_id = _company_id AND l.installment_id = _installment.id;
  IF jsonb_array_length(_lines) = 0 THEN RAISE EXCEPTION 'Fee installment has no valid invoice lines'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_fee_installment_lines l
    LEFT JOIN public.tax_codes t ON t.company_id = l.company_id AND t.id = l.tax_code_id
      AND t.is_active AND t.applies_to IN ('sales','both')
    LEFT JOIN public.tax_rates r ON r.company_id = t.company_id AND r.id = t.tax_rate_id
      AND r.is_active AND r.effective_from <= _invoice_date AND (r.effective_to IS NULL OR r.effective_to >= _invoice_date)
    WHERE l.company_id = _company_id AND l.installment_id = _installment.id
      AND l.tax_code_id IS NOT NULL AND r.id IS NULL
  ) THEN RAISE EXCEPTION 'A fee tax code is not effective on the invoice date'; END IF;

  _invoice := public.save_sales_document_draft(jsonb_build_object(
    'kind', 'invoice', 'company_id', _company_id, 'contact_id', _billing_contact,
    'doc_date', _invoice_date, 'due_date', _installment.due_date,
    'currency_code', _plan.currency_code, 'fx_rate_to_base', 1,
    'memo', format('Education fees · %s · %s · %s', _student.student_number, _plan.code, _installment.name),
    'lines', _lines
  ));
  _invoice_id := NULLIF(_invoice->>'id','')::UUID;
  IF _invoice_id IS NULL THEN RAISE EXCEPTION 'Sales did not return the generated invoice'; END IF;
  INSERT INTO public.education_fee_invoices(company_id, enrolment_id, installment_id,
    billing_contact_id, sales_invoice_id, created_by)
  VALUES (_company_id, _enrolment_id, _installment_id, _billing_contact, _invoice_id, auth.uid())
  RETURNING id INTO _existing.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'fee_invoice.drafted', 'sales_invoice', _invoice_id,
    jsonb_build_object('student_id', _student.id, 'installment_id', _installment.id,
      'billing_contact_id', _billing_contact, 'currency_code', _plan.currency_code));
  RETURN _invoice || jsonb_build_object('fee_invoice_id', _existing.id, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.education_fee_workspace(UUID),
  public.education_save_student_billing_contact(UUID, JSONB), public.education_save_fee_item(UUID, JSONB),
  public.education_save_fee_plan(UUID, JSONB), public.education_save_fee_installment(UUID, JSONB),
  public.education_activate_fee_plan(UUID, UUID), public.education_generate_fee_invoice(UUID, UUID, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_fee_workspace(UUID),
  public.education_save_student_billing_contact(UUID, JSONB), public.education_save_fee_item(UUID, JSONB),
  public.education_save_fee_plan(UUID, JSONB), public.education_save_fee_installment(UUID, JSONB),
  public.education_activate_fee_plan(UUID, UUID), public.education_generate_fee_invoice(UUID, UUID, UUID)
  TO authenticated;

COMMENT ON TABLE public.education_fee_invoices IS
  'Links each student and fee installment to one canonical Sales invoice; receipt allocation and journal posting remain in Sales/AR.';
