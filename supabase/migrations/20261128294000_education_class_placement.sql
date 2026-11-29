SET LOCAL lock_timeout = '5s';

ALTER TABLE public.education_enrolments
  ADD COLUMN class_section_id UUID;
ALTER TABLE public.education_enrolments
  ADD CONSTRAINT education_enrolments_class_section_fk
  FOREIGN KEY (company_id, class_section_id)
  REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT;
CREATE INDEX education_enrolments_class_section_idx
  ON public.education_enrolments(company_id, class_section_id, status)
  WHERE class_section_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.education_assign_student_class(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _enrolment_id UUID := NULLIF(_payload->>'enrolment_id','')::UUID;
  _class_id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _enrolment public.education_enrolments;
  _class public.education_class_sections;
  _previous_class UUID;
  _occupied INTEGER;
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.manage');
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF _enrolment_id IS NULL THEN RAISE EXCEPTION 'Choose an enrolment'; END IF;

  SELECT * INTO _enrolment FROM public.education_enrolments
    WHERE company_id = _company_id AND id = _enrolment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Enrolment not found'; END IF;
  IF _enrolment.status <> 'active' THEN RAISE EXCEPTION 'Only active enrolments can be placed in a class'; END IF;
  _previous_class := _enrolment.class_section_id;
  IF _previous_class IS NOT DISTINCT FROM _class_id THEN
    RETURN jsonb_build_object('id', _enrolment.id, 'status', 'unchanged', 'class_section_id', _class_id);
  END IF;

  IF _class_id IS NOT NULL THEN
    SELECT * INTO _class FROM public.education_class_sections
      WHERE company_id = _company_id AND id = _class_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Class section not found'; END IF;
    IF _class.status <> 'active' THEN RAISE EXCEPTION 'Choose an active class section'; END IF;
    IF _class.campus_id <> _enrolment.campus_id OR _class.academic_year_id <> _enrolment.academic_year_id THEN
      RAISE EXCEPTION 'Class section must match the enrolment campus and academic year';
    END IF;
    SELECT count(*) INTO _occupied FROM public.education_enrolments
      WHERE company_id = _company_id AND class_section_id = _class.id AND status = 'active';
    IF _occupied >= _class.capacity THEN RAISE EXCEPTION 'Class section is at capacity'; END IF;
  END IF;

  UPDATE public.education_enrolments SET class_section_id = _class_id
    WHERE company_id = _company_id AND id = _enrolment.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, CASE WHEN _class_id IS NULL THEN 'student.class_unassigned' ELSE 'student.class_assigned' END,
      'enrolment', _enrolment.id,
      jsonb_build_object('previous_class_section_id', _previous_class, 'class_section_id', _class_id));
  RETURN jsonb_build_object('id', _enrolment.id, 'status', 'assigned', 'class_section_id', _class_id);
END;
$$;

REVOKE ALL ON FUNCTION public.education_assign_student_class(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_assign_student_class(UUID, JSONB) TO authenticated;

COMMENT ON COLUMN public.education_enrolments.class_section_id IS
  'Optional active class placement. Assignment is permission checked and serialised under the class row lock to enforce capacity.';
