SET LOCAL lock_timeout = '5s';

CREATE TABLE public.education_academic_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL,
  term_number INTEGER NOT NULL CHECK (term_number BETWEEN 1 AND 20),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, academic_year_id, term_number),
  UNIQUE (company_id, academic_year_id, code),
  FOREIGN KEY (company_id, academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 160),
  CHECK (starts_on < ends_on)
);

CREATE INDEX education_academic_terms_calendar_idx
  ON public.education_academic_terms (company_id, academic_year_id, starts_on, term_number);

CREATE UNIQUE INDEX education_academic_terms_one_active_idx
  ON public.education_academic_terms (company_id, academic_year_id)
  WHERE status = 'active';

CREATE OR REPLACE FUNCTION public.education_save_academic_term(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _year public.education_academic_years;
  _term public.education_academic_terms;
  _year_id UUID := NULLIF(_payload->>'academic_year_id','')::UUID;
  _term_id UUID := NULLIF(_payload->>'term_id','')::UUID;
  _term_number INTEGER := NULLIF(_payload->>'term_number','')::INTEGER;
  _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _starts_on DATE := NULLIF(_payload->>'starts_on','')::DATE;
  _ends_on DATE := NULLIF(_payload->>'ends_on','')::DATE;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF _year_id IS NULL THEN RAISE EXCEPTION 'Academic year is required'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _year_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Academic year not found'; END IF;
  IF _year.status = 'closed' THEN RAISE EXCEPTION 'Terms cannot be changed in a closed academic year'; END IF;
  IF _term_number IS NULL OR _term_number NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Term number must be from 1 to 20'; END IF;
  IF length(_code) NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'Term code must be from 1 to 24 characters'; END IF;
  IF length(_name) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Term name is required'; END IF;
  IF _starts_on IS NULL OR _ends_on IS NULL OR _starts_on >= _ends_on THEN RAISE EXCEPTION 'Term end must follow its start'; END IF;
  IF _starts_on < _year.starts_on OR _ends_on > _year.ends_on THEN RAISE EXCEPTION 'Term dates must stay within the academic year'; END IF;

  IF _term_id IS NOT NULL THEN
    SELECT * INTO _term FROM public.education_academic_terms
      WHERE company_id = _company_id AND academic_year_id = _year_id AND id = _term_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Academic term not found'; END IF;
    IF _term.status <> 'draft' THEN RAISE EXCEPTION 'Only draft academic terms can be edited'; END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.education_academic_terms t
    WHERE t.company_id = _company_id AND t.academic_year_id = _year_id
      AND t.id IS DISTINCT FROM _term_id
      AND t.term_number = _term_number
  ) THEN RAISE EXCEPTION 'Term number is already used in this academic year'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_academic_terms t
    WHERE t.company_id = _company_id AND t.academic_year_id = _year_id
      AND t.id IS DISTINCT FROM _term_id
      AND t.starts_on <= _ends_on AND t.ends_on >= _starts_on
  ) THEN RAISE EXCEPTION 'Academic terms cannot overlap within a year'; END IF;

  IF _term_id IS NULL THEN
    INSERT INTO public.education_academic_terms(
      company_id, academic_year_id, term_number, code, name, starts_on, ends_on, created_by
    ) VALUES (_company_id, _year_id, _term_number, _code, _name, _starts_on, _ends_on, auth.uid())
    RETURNING * INTO _term;
    INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'academic_term.created', 'academic_term', _term.id,
      jsonb_build_object('academic_year_id', _year_id, 'term_number', _term_number, 'starts_on', _starts_on, 'ends_on', _ends_on));
  ELSE
    UPDATE public.education_academic_terms
    SET term_number = _term_number, code = _code, name = _name, starts_on = _starts_on,
      ends_on = _ends_on, updated_at = now()
    WHERE company_id = _company_id AND id = _term_id
    RETURNING * INTO _term;
    INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'academic_term.updated', 'academic_term', _term.id,
      jsonb_build_object('academic_year_id', _year_id, 'term_number', _term_number, 'starts_on', _starts_on, 'ends_on', _ends_on));
  END IF;

  RETURN jsonb_build_object('id', _term.id, 'status', _term.status, 'term_number', _term.term_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_academic_term_status(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _year public.education_academic_years;
  _term public.education_academic_terms;
  _year_id UUID := NULLIF(_payload->>'academic_year_id','')::UUID;
  _term_id UUID := NULLIF(_payload->>'term_id','')::UUID;
  _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _year_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Academic year not found'; END IF;
  SELECT * INTO _term FROM public.education_academic_terms
    WHERE company_id = _company_id AND academic_year_id = _year_id AND id = _term_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Academic term not found'; END IF;
  IF _status IS NULL OR _status NOT IN ('active','closed')
    OR (_status = 'active' AND (_term.status <> 'draft' OR _year.status <> 'active'))
    OR (_status = 'closed' AND _term.status <> 'active') THEN
    RAISE EXCEPTION 'Unsupported academic term transition; activate a term only in an active year';
  END IF;
  IF _status = 'active' AND EXISTS (
    SELECT 1 FROM public.education_academic_terms t
    WHERE t.company_id = _company_id AND t.academic_year_id = _year_id
      AND t.id <> _term_id AND t.status = 'active'
  ) THEN RAISE EXCEPTION 'Another academic term is already active for this year'; END IF;

  UPDATE public.education_academic_terms SET status = _status, updated_at = now()
    WHERE company_id = _company_id AND id = _term_id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'academic_term.' || _status, 'academic_term', _term_id,
    jsonb_build_object('academic_year_id', _year_id, 'previous_status', _term.status));
  RETURN jsonb_build_object('id', _term_id, 'status', _status, 'term_number', _term.term_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_academic_year_status(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _year public.education_academic_years; _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _year FROM public.education_academic_years
    WHERE id = (_payload->>'academic_year_id')::UUID AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Academic year not found'; END IF;
  IF _status IS NULL OR _status NOT IN ('active','closed')
    OR (_status = 'active' AND _year.status <> 'draft')
    OR (_status = 'closed' AND _year.status <> 'active') THEN
    RAISE EXCEPTION 'Unsupported academic year transition';
  END IF;
  IF _status = 'active' AND EXISTS (
    SELECT 1 FROM public.education_academic_years y
    WHERE y.company_id = _company_id AND y.id <> _year.id AND y.status = 'active'
      AND y.campus_id IS NOT DISTINCT FROM _year.campus_id
  ) THEN RAISE EXCEPTION 'Another academic year is already active for this campus'; END IF;
  IF _status = 'closed' AND EXISTS (
    SELECT 1 FROM public.education_academic_terms t
    WHERE t.company_id = _company_id AND t.academic_year_id = _year.id AND t.status <> 'closed'
  ) THEN RAISE EXCEPTION 'Close all academic terms before closing the academic year'; END IF;
  UPDATE public.education_academic_years SET status = _status WHERE id = _year.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'academic_year.' || _status, 'academic_year', _year.id,
    jsonb_build_object('previous_status', _year.status));
  RETURN jsonb_build_object('id', _year.id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_workspace(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _result JSONB;
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  SELECT jsonb_build_object(
    'settings', (SELECT to_jsonb(s) - 'created_by' - 'updated_by' FROM public.education_settings s WHERE company_id = _company_id),
    'campuses', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY c.name) FROM public.education_campuses c WHERE company_id = _company_id), '[]'::jsonb),
    'academic_years', COALESCE((SELECT jsonb_agg(to_jsonb(y) - 'created_by' ORDER BY y.starts_on DESC) FROM public.education_academic_years y WHERE company_id = _company_id), '[]'::jsonb),
    'academic_terms', COALESCE((
      SELECT jsonb_agg(to_jsonb(t) - 'created_by' ORDER BY y.starts_on DESC, t.term_number)
      FROM public.education_academic_terms t
      JOIN public.education_academic_years y ON y.company_id = t.company_id AND y.id = t.academic_year_id
      WHERE t.company_id = _company_id
    ), '[]'::jsonb),
    'admissions', CASE WHEN public.has_company_permission(_company_id, 'education.admissions.view')
      THEN COALESCE((SELECT jsonb_agg(to_jsonb(a) - 'created_by' - 'decided_by' ORDER BY a.submitted_on DESC, a.created_at DESC) FROM public.education_admissions a WHERE company_id = _company_id), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'students', CASE WHEN public.has_company_permission(_company_id, 'education.students.view')
      THEN COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'created_by' ORDER BY s.last_name, s.first_name) FROM public.education_students s WHERE company_id = _company_id), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'guardians', CASE WHEN public.has_company_permission(_company_id, 'education.students.view')
      THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'student_id', link.student_id, 'guardian_id', guardian.id,
        'full_name', guardian.full_name, 'email', guardian.email, 'phone', guardian.phone,
        'relationship', link.relationship, 'is_primary', link.is_primary
      ) ORDER BY link.is_primary DESC, guardian.full_name)
        FROM public.education_student_guardians link
        JOIN public.education_guardians guardian ON guardian.company_id = link.company_id AND guardian.id = link.guardian_id
        WHERE link.company_id = _company_id), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'enrolments', CASE WHEN public.has_company_permission(_company_id, 'education.students.view')
      THEN COALESCE((SELECT jsonb_agg(to_jsonb(e) - 'created_by' ORDER BY e.enrolled_on DESC) FROM public.education_enrolments e WHERE company_id = _company_id), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'metrics', jsonb_build_object(
      'applications', CASE WHEN public.has_company_permission(_company_id, 'education.admissions.view') THEN (SELECT count(*) FROM public.education_admissions WHERE company_id = _company_id) ELSE NULL END,
      'students', CASE WHEN public.has_company_permission(_company_id, 'education.students.view') THEN (SELECT count(*) FROM public.education_students WHERE company_id = _company_id) ELSE NULL END,
      'active_enrolments', CASE WHEN public.has_company_permission(_company_id, 'education.students.view') THEN (SELECT count(*) FROM public.education_enrolments WHERE company_id = _company_id AND status = 'active') ELSE NULL END
    ),
    'audit', CASE WHEN public.has_company_permission(_company_id, 'audit.view')
      THEN COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (SELECT * FROM public.education_audit_log WHERE company_id = _company_id ORDER BY created_at DESC LIMIT 50) l), '[]'::jsonb)
      ELSE '[]'::jsonb END
  ) INTO _result;
  RETURN _result;
END;
$$;

ALTER TABLE public.education_academic_terms ENABLE ROW LEVEL SECURITY;
CREATE POLICY education_academic_terms_select ON public.education_academic_terms FOR SELECT TO authenticated
  USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
REVOKE ALL ON public.education_academic_terms FROM anon, authenticated;
GRANT SELECT ON public.education_academic_terms TO authenticated;
REVOKE ALL ON FUNCTION public.education_save_academic_term(UUID, JSONB), public.education_set_academic_term_status(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_save_academic_term(UUID, JSONB), public.education_set_academic_term_status(UUID, JSONB) TO authenticated;

COMMENT ON TABLE public.education_academic_terms IS
  'Academic calendar periods are independent from accounting periods; date overlaps are rejected inside each academic year.';
