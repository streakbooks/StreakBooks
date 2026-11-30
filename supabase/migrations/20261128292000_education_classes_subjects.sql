SET LOCAL lock_timeout = '5s';

CREATE TABLE public.education_class_sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  campus_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, academic_year_id, code),
  FOREIGN KEY (company_id, campus_id)
    REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 120),
  CHECK (length(trim(grade_level)) BETWEEN 1 AND 48)
);

CREATE INDEX education_class_sections_year_idx
  ON public.education_class_sections (company_id, academic_year_id, status, grade_level, name);

CREATE TABLE public.education_subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  subject_group TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, code),
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 120),
  CHECK (subject_group IS NULL OR length(trim(subject_group)) BETWEEN 1 AND 64)
);

CREATE INDEX education_subjects_company_status_idx
  ON public.education_subjects (company_id, status, name);

CREATE TABLE public.education_class_subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  class_section_id UUID NOT NULL,
  subject_id UUID NOT NULL,
  weekly_periods INTEGER NOT NULL CHECK (weekly_periods BETWEEN 1 AND 50),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, class_section_id, subject_id),
  FOREIGN KEY (company_id, class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, subject_id)
    REFERENCES public.education_subjects(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX education_class_subjects_class_idx
  ON public.education_class_subjects (company_id, class_section_id);

CREATE OR REPLACE FUNCTION public.education_create_class_section(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _year public.education_academic_years;
  _id UUID;
  _campus_id UUID := NULLIF(_payload->>'campus_id','')::UUID;
  _year_id UUID := NULLIF(_payload->>'academic_year_id','')::UUID;
  _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _grade TEXT := trim(COALESCE(_payload->>'grade_level',''));
  _capacity INTEGER := NULLIF(_payload->>'capacity','')::INTEGER;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF _year_id IS NULL OR _campus_id IS NULL THEN RAISE EXCEPTION 'Choose a campus and academic year'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _year_id FOR UPDATE;
  IF NOT FOUND OR _year.campus_id IS DISTINCT FROM _campus_id THEN
    RAISE EXCEPTION 'Choose an academic year for this campus';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_campuses
      WHERE company_id = _company_id AND id = _campus_id AND status = 'active') THEN
    RAISE EXCEPTION 'Choose an active campus in this organisation';
  END IF;
  IF _year.status = 'closed' THEN RAISE EXCEPTION 'Classes cannot be added to a closed academic year'; END IF;
  IF length(_code) NOT BETWEEN 1 AND 24 OR length(_name) NOT BETWEEN 1 AND 120
    OR length(_grade) NOT BETWEEN 1 AND 48 THEN RAISE EXCEPTION 'Enter a valid class name, code and grade level'; END IF;
  IF _capacity IS NULL OR _capacity NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Class capacity must be from 1 to 2000'; END IF;
  INSERT INTO public.education_class_sections(company_id, campus_id, academic_year_id, code, name, grade_level, capacity, created_by)
    VALUES (_company_id, _campus_id, _year_id, _code, _name, _grade, _capacity, auth.uid())
    RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'class_section.created', 'class_section', _id,
      jsonb_build_object('academic_year_id', _year_id, 'campus_id', _campus_id, 'code', _code));
  RETURN jsonb_build_object('id', _id, 'status', 'draft');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_class_section_status(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class public.education_class_sections;
  _year public.education_academic_years;
  _id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class section not found'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _class.academic_year_id FOR UPDATE;
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _id FOR UPDATE;
  IF _status IS NULL OR _status NOT IN ('active','closed')
    OR (_status = 'active' AND (_class.status <> 'draft' OR _year.status <> 'active'))
    OR (_status = 'closed' AND _class.status NOT IN ('draft','active')) THEN
    RAISE EXCEPTION 'Unsupported class transition; activate a class only in an active academic year';
  END IF;
  UPDATE public.education_class_sections SET status = _status, updated_at = now()
    WHERE company_id = _company_id AND id = _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'class_section.' || _status, 'class_section', _id,
      jsonb_build_object('previous_status', _class.status, 'academic_year_id', _class.academic_year_id));
  RETURN jsonb_build_object('id', _id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_create_subject(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID; _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name','')); _group TEXT := NULLIF(trim(_payload->>'subject_group'),'');
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF length(_code) NOT BETWEEN 1 AND 24 OR length(_name) NOT BETWEEN 1 AND 120
    OR (_group IS NOT NULL AND length(_group) > 64) THEN RAISE EXCEPTION 'Enter a valid subject code and name'; END IF;
  INSERT INTO public.education_subjects(company_id, code, name, subject_group, created_by)
    VALUES (_company_id, _code, _name, _group, auth.uid()) RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'subject.created', 'subject', _id, jsonb_build_object('code', _code));
  RETURN jsonb_build_object('id', _id, 'status', 'active');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_assign_class_subject(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class_id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _subject_id UUID := NULLIF(_payload->>'subject_id','')::UUID;
  _periods INTEGER := NULLIF(_payload->>'weekly_periods','')::INTEGER;
  _class public.education_class_sections;
  _year public.education_academic_years;
  _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _class_id;
  IF NOT FOUND OR _class.status = 'closed' THEN RAISE EXCEPTION 'Choose an open class section'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _class.academic_year_id FOR UPDATE;
  IF _year.status = 'closed' THEN RAISE EXCEPTION 'Cannot change subjects in a closed academic year'; END IF;
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _class_id FOR UPDATE;
  IF _class.status = 'closed' THEN RAISE EXCEPTION 'Choose an open class section'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_subjects
      WHERE company_id = _company_id AND id = _subject_id AND status = 'active') THEN
    RAISE EXCEPTION 'Choose an active subject in this organisation';
  END IF;
  IF _periods IS NULL OR _periods NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Weekly periods must be from 1 to 50'; END IF;
  INSERT INTO public.education_class_subjects(company_id, class_section_id, subject_id, weekly_periods, created_by)
    VALUES (_company_id, _class_id, _subject_id, _periods, auth.uid())
    ON CONFLICT (company_id, class_section_id, subject_id)
    DO UPDATE SET weekly_periods = EXCLUDED.weekly_periods
    RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'class_subject.assigned', 'class_subject', _id,
      jsonb_build_object('class_section_id', _class_id, 'subject_id', _subject_id, 'weekly_periods', _periods));
  RETURN jsonb_build_object('id', _id, 'status', 'assigned');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_academic_year_status(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _year public.education_academic_years; _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _year FROM public.education_academic_years
    WHERE id = NULLIF(_payload->>'academic_year_id','')::UUID AND company_id = _company_id FOR UPDATE;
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
  IF _status = 'closed' AND EXISTS (
    SELECT 1 FROM public.education_class_sections c
    WHERE c.company_id = _company_id AND c.academic_year_id = _year.id AND c.status <> 'closed'
  ) THEN RAISE EXCEPTION 'Close or archive all class sections before closing the academic year'; END IF;
  UPDATE public.education_academic_years SET status = _status WHERE id = _year.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'academic_year.' || _status, 'academic_year', _year.id,
      jsonb_build_object('previous_status', _year.status));
  RETURN jsonb_build_object('id', _year.id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_academic_catalogue(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  RETURN jsonb_build_object(
    'class_sections', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY y.starts_on DESC, c.grade_level, c.name)
      FROM public.education_class_sections c
      JOIN public.education_academic_years y ON y.company_id = c.company_id AND y.id = c.academic_year_id
      WHERE c.company_id = _company_id), '[]'::jsonb),
    'subjects', COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'created_by' ORDER BY s.name)
      FROM public.education_subjects s WHERE s.company_id = _company_id), '[]'::jsonb),
    'class_subjects', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', cs.id, 'class_section_id', cs.class_section_id, 'subject_id', cs.subject_id,
      'weekly_periods', cs.weekly_periods, 'subject_code', s.code, 'subject_name', s.name
    ) ORDER BY c.name, s.name)
      FROM public.education_class_subjects cs
      JOIN public.education_class_sections c ON c.company_id = cs.company_id AND c.id = cs.class_section_id
      JOIN public.education_subjects s ON s.company_id = cs.company_id AND s.id = cs.subject_id
      WHERE cs.company_id = _company_id), '[]'::jsonb)
  );
END;
$$;

ALTER TABLE public.education_class_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_class_subjects ENABLE ROW LEVEL SECURITY;
CREATE POLICY education_class_sections_select ON public.education_class_sections FOR SELECT TO authenticated
  USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
CREATE POLICY education_subjects_select ON public.education_subjects FOR SELECT TO authenticated
  USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
CREATE POLICY education_class_subjects_select ON public.education_class_subjects FOR SELECT TO authenticated
  USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
REVOKE ALL ON public.education_class_sections, public.education_subjects, public.education_class_subjects FROM anon, authenticated;
GRANT SELECT ON public.education_class_sections, public.education_subjects, public.education_class_subjects TO authenticated;
REVOKE ALL ON FUNCTION public.education_create_class_section(UUID, JSONB),
  public.education_set_class_section_status(UUID, JSONB), public.education_create_subject(UUID, JSONB),
  public.education_assign_class_subject(UUID, JSONB), public.education_academic_catalogue(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_create_class_section(UUID, JSONB),
  public.education_set_class_section_status(UUID, JSONB), public.education_create_subject(UUID, JSONB),
  public.education_assign_class_subject(UUID, JSONB), public.education_academic_catalogue(UUID) TO authenticated;

COMMENT ON TABLE public.education_class_sections IS
  'Company-scoped class sections are attached to a campus and academic year; all writes use permission-checked RPCs.';
