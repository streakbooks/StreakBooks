SET LOCAL lock_timeout = '5s';

-- payroll_employees is the canonical employee directory. The composite key
-- allows Education to enforce that an assigned employee belongs to this company.
CREATE UNIQUE INDEX IF NOT EXISTS payroll_employees_company_id_pair_idx
  ON public.payroll_employees (company_id, id);

ALTER TABLE public.education_class_subjects
  ADD COLUMN teacher_employee_id UUID;
ALTER TABLE public.education_class_subjects
  ADD CONSTRAINT education_class_subjects_teacher_employee_fk
  FOREIGN KEY (company_id, teacher_employee_id)
  REFERENCES public.payroll_employees (company_id, id) ON DELETE RESTRICT;
CREATE INDEX education_class_subjects_teacher_idx
  ON public.education_class_subjects (company_id, teacher_employee_id)
  WHERE teacher_employee_id IS NOT NULL;

-- Teacher employee identifiers are permission-sensitive, so expose class-subject
-- links through the permission-filtered catalogue RPC instead of table SELECT.
REVOKE SELECT ON public.education_class_subjects FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_assign_class_subject(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class_id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _subject_id UUID := NULLIF(_payload->>'subject_id','')::UUID;
  _teacher_id UUID := NULLIF(_payload->>'teacher_employee_id','')::UUID;
  _clear_teacher BOOLEAN := COALESCE((_payload->>'clear_teacher')::BOOLEAN, false);
  _periods INTEGER := NULLIF(_payload->>'weekly_periods','')::INTEGER;
  _class public.education_class_sections;
  _year public.education_academic_years;
  _existing public.education_class_subjects;
  _id UUID;
  _action TEXT;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF _teacher_id IS NOT NULL OR _clear_teacher THEN
    PERFORM public.education_require(_company_id, 'payroll.view');
  END IF;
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
  IF _teacher_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.payroll_employees
    WHERE company_id = _company_id AND id = _teacher_id AND status = 'active'
  ) THEN RAISE EXCEPTION 'Choose an active employee in this organisation'; END IF;

  SELECT * INTO _existing FROM public.education_class_subjects
    WHERE company_id = _company_id AND class_section_id = _class_id AND subject_id = _subject_id FOR UPDATE;
  _action := CASE WHEN FOUND THEN 'class_subject.updated' ELSE 'class_subject.assigned' END;
  INSERT INTO public.education_class_subjects(
    company_id, class_section_id, subject_id, weekly_periods, teacher_employee_id, created_by
  ) VALUES (_company_id, _class_id, _subject_id, _periods, _teacher_id, auth.uid())
    ON CONFLICT (company_id, class_section_id, subject_id)
    DO UPDATE SET
      weekly_periods = EXCLUDED.weekly_periods,
      teacher_employee_id = CASE
        WHEN _clear_teacher THEN NULL
        WHEN EXCLUDED.teacher_employee_id IS NOT NULL THEN EXCLUDED.teacher_employee_id
        ELSE public.education_class_subjects.teacher_employee_id
      END
    RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, _action, 'class_subject', _id,
      jsonb_build_object(
        'class_section_id', _class_id,
        'subject_id', _subject_id,
        'weekly_periods', _periods,
        'teacher_assignment_changed', (_clear_teacher OR _teacher_id IS NOT NULL)
      ));
  RETURN jsonb_build_object('id', _id, 'status', 'assigned');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_academic_catalogue(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _can_view_payroll BOOLEAN;
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  _can_view_payroll := public.has_company_permission(_company_id, 'payroll.view');
  RETURN jsonb_build_object(
    'class_sections', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY y.starts_on DESC, c.grade_level, c.name)
      FROM public.education_class_sections c
      JOIN public.education_academic_years y ON y.company_id = c.company_id AND y.id = c.academic_year_id
      WHERE c.company_id = _company_id), '[]'::jsonb),
    'subjects', COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'created_by' ORDER BY s.name)
      FROM public.education_subjects s WHERE s.company_id = _company_id), '[]'::jsonb),
    'class_subjects', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', cs.id, 'class_section_id', cs.class_section_id, 'subject_id', cs.subject_id,
      'weekly_periods', cs.weekly_periods, 'subject_code', s.code, 'subject_name', s.name,
      'teacher_employee_id', CASE WHEN _can_view_payroll THEN cs.teacher_employee_id ELSE NULL END,
      'teacher_name', CASE WHEN _can_view_payroll AND e.id IS NOT NULL THEN concat_ws(' ', e.first_name, e.last_name) ELSE NULL END
    ) ORDER BY c.name, s.name)
      FROM public.education_class_subjects cs
      JOIN public.education_class_sections c ON c.company_id = cs.company_id AND c.id = cs.class_section_id
      JOIN public.education_subjects s ON s.company_id = cs.company_id AND s.id = cs.subject_id
      LEFT JOIN public.payroll_employees e ON e.company_id = cs.company_id AND e.id = cs.teacher_employee_id
      WHERE cs.company_id = _company_id), '[]'::jsonb),
    'teachers', CASE WHEN _can_view_payroll THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'first_name', e.first_name, 'last_name', e.last_name, 'designation', e.designation
      ) ORDER BY e.last_name, e.first_name)
      FROM public.payroll_employees e
      WHERE e.company_id = _company_id AND e.status = 'active'
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.education_assign_class_subject(UUID, JSONB),
  public.education_academic_catalogue(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_assign_class_subject(UUID, JSONB),
  public.education_academic_catalogue(UUID) TO authenticated;

COMMENT ON COLUMN public.education_class_subjects.teacher_employee_id IS
  'References the canonical company payroll employee record. Read and assignment require payroll.view in addition to Education permissions.';
