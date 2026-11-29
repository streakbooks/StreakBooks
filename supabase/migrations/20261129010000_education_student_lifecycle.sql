-- Enrolment dates follow the organisation's configured local calendar, so the
-- lifecycle date floor and a newly-created enrolment cannot disagree at UTC day boundaries.
CREATE OR REPLACE FUNCTION public.education_enrol_admission(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _application public.education_admissions;
  _student UUID;
  _guardian UUID;
  _enrolment UUID;
  _number TEXT;
  _existing_student RECORD;
  _local_today DATE;
  _enrolled_on DATE;
BEGIN
  PERFORM public.education_require(_company_id, 'education.admissions.manage');
  PERFORM public.education_require(_company_id, 'education.students.manage');
  SELECT COALESCE(timezone(settings.timezone, now())::DATE, CURRENT_DATE)
  INTO _local_today
  FROM public.education_settings AS settings
  WHERE settings.company_id = _company_id;
  _local_today := COALESCE(_local_today, CURRENT_DATE);
  _enrolled_on := COALESCE(NULLIF(_payload->>'enrolled_on', '')::DATE, _local_today);
  SELECT * INTO _application FROM public.education_admissions
  WHERE id = (_payload->>'admission_id')::UUID AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  SELECT id, student_number INTO _existing_student FROM public.education_students
  WHERE company_id = _company_id AND source_admission_id = _application.id;
  IF FOUND THEN
    SELECT id INTO _enrolment FROM public.education_enrolments
    WHERE company_id = _company_id AND student_id = _existing_student.id
    ORDER BY created_at DESC LIMIT 1;
    RETURN jsonb_build_object('id', _existing_student.id, 'student_number', _existing_student.student_number,
      'enrolment_id', _enrolment, 'status', 'active', 'replayed', true);
  END IF;
  IF _application.status <> 'accepted' THEN RAISE EXCEPTION 'Application must be accepted before enrolment'; END IF;
  _number := public.education_next_number(_company_id, 'student', 'STU-');
  INSERT INTO public.education_students(company_id, campus_id, student_number, first_name, last_name, date_of_birth, source_admission_id, created_by)
  VALUES (_company_id, _application.campus_id, _number, _application.applicant_first_name, _application.applicant_last_name, _application.date_of_birth, _application.id, auth.uid()) RETURNING id INTO _student;
  INSERT INTO public.education_guardians(company_id, full_name, email, phone, created_by)
  VALUES (_company_id, trim(_application.guardian_name), lower(trim(_application.guardian_email)), NULLIF(trim(_application.guardian_phone), ''), auth.uid())
  ON CONFLICT (company_id, email) DO NOTHING RETURNING id INTO _guardian;
  IF _guardian IS NULL THEN
    SELECT id INTO _guardian FROM public.education_guardians
    WHERE company_id = _company_id AND email = lower(trim(_application.guardian_email));
  END IF;
  INSERT INTO public.education_student_guardians(company_id, student_id, guardian_id, relationship, is_primary, created_by)
  VALUES (_company_id, _student, _guardian, 'guardian', true, auth.uid());
  INSERT INTO public.education_enrolments(company_id, student_id, campus_id, academic_year_id, enrolled_on, created_by)
  VALUES (_company_id, _student, _application.campus_id, _application.academic_year_id, _enrolled_on, auth.uid()) RETURNING id INTO _enrolment;
  UPDATE public.education_admissions SET status = 'enrolled', decided_by = auth.uid(), decided_at = now()
  WHERE id = _application.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'student.enrolled', 'student', _student,
    jsonb_build_object('admission_id', _application.id, 'enrolment_id', _enrolment, 'primary_guardian_id', _guardian));
  RETURN jsonb_build_object('id', _student, 'student_number', _number, 'enrolment_id', _enrolment, 'status', 'active');
END;
$$;

CREATE TABLE public.education_student_lifecycle_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('transfer', 'withdrawal')),
  from_enrolment_id UUID NOT NULL,
  to_enrolment_id UUID,
  from_campus_id UUID NOT NULL,
  to_campus_id UUID,
  from_academic_year_id UUID NOT NULL,
  to_academic_year_id UUID,
  from_class_section_id UUID,
  to_class_section_id UUID,
  effective_on DATE NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  request_id UUID NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 32),
  actor_id UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, request_id),
  FOREIGN KEY (company_id, student_id)
    REFERENCES public.education_students(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, from_enrolment_id)
    REFERENCES public.education_enrolments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, to_enrolment_id)
    REFERENCES public.education_enrolments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, from_campus_id)
    REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, to_campus_id)
    REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, from_academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, to_academic_year_id)
    REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, from_class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, to_class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT,
  CHECK (
    (event_type = 'transfer'
      AND to_enrolment_id IS NOT NULL
      AND to_campus_id IS NOT NULL
      AND to_academic_year_id IS NOT NULL
      AND from_campus_id <> to_campus_id)
    OR
    (event_type = 'withdrawal'
      AND to_enrolment_id IS NULL
      AND to_campus_id IS NULL
      AND to_academic_year_id IS NULL
      AND to_class_section_id IS NULL)
  )
);

CREATE INDEX education_student_lifecycle_history_idx
  ON public.education_student_lifecycle_events(company_id, student_id, effective_on DESC, created_at DESC);

ALTER TABLE public.education_student_lifecycle_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY education_student_lifecycle_history_select
  ON public.education_student_lifecycle_events
  FOR SELECT TO authenticated
  USING (
    public.is_company_member(company_id)
    AND public.has_company_permission(company_id, 'education.students.view')
  );

REVOKE ALL ON public.education_student_lifecycle_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_change_student_lifecycle(
  _company_id UUID,
  _payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _event_type TEXT := COALESCE(NULLIF(trim(_payload->>'event_type'), ''), '');
  _source_enrolment_id UUID := NULLIF(_payload->>'source_enrolment_id', '')::UUID;
  _destination_year_id UUID := NULLIF(_payload->>'destination_academic_year_id', '')::UUID;
  _destination_class_id UUID := NULLIF(_payload->>'destination_class_section_id', '')::UUID;
  _request_id UUID := NULLIF(_payload->>'request_id', '')::UUID;
  _effective_on DATE := NULLIF(_payload->>'effective_on', '')::DATE;
  _reason TEXT := trim(COALESCE(_payload->>'reason', ''));
  _request_hash TEXT;
  _existing public.education_student_lifecycle_events;
  _source public.education_enrolments;
  _student public.education_students;
  _destination_year public.education_academic_years;
  _destination_campus_status TEXT;
  _source_year_status TEXT;
  _local_today DATE;
  _active_enrolments INTEGER;
  _destination_enrolment_id UUID;
  _event_id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.view');
  PERFORM public.education_require(_company_id, 'education.students.manage');
  IF _event_type = 'transfer' THEN
    PERFORM public.education_require(_company_id, 'education.academics.manage');
  ELSIF _event_type <> 'withdrawal' THEN
    RAISE EXCEPTION 'Choose transfer or withdrawal';
  END IF;

  IF _source_enrolment_id IS NULL THEN RAISE EXCEPTION 'Choose an active enrolment'; END IF;
  IF _request_id IS NULL THEN RAISE EXCEPTION 'A request identifier is required'; END IF;
  IF _effective_on IS NULL THEN RAISE EXCEPTION 'Choose an effective date'; END IF;
  IF length(_reason) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Enter a reason of 1 to 500 characters'; END IF;
  IF _event_type = 'transfer' AND _destination_year_id IS NULL THEN
    RAISE EXCEPTION 'Choose an active academic year at the destination campus';
  END IF;

  _request_hash := md5((_payload - 'request_id')::TEXT);
  PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::TEXT || ':' || _request_id::TEXT, 0));
  SELECT * INTO _existing
  FROM public.education_student_lifecycle_events
  WHERE company_id = _company_id AND request_id = _request_id;
  IF FOUND THEN
    IF _existing.request_hash <> _request_hash THEN
      RAISE EXCEPTION 'This request identifier was already used for different student details';
    END IF;
    RETURN jsonb_build_object(
      'id', _existing.id,
      'status', 'replayed',
      'event_type', _existing.event_type,
      'student_id', _existing.student_id,
      'enrolment_id', _existing.to_enrolment_id
    );
  END IF;

  SELECT COALESCE(timezone(settings.timezone, now())::DATE, CURRENT_DATE)
  INTO _local_today
  FROM public.education_settings AS settings
  WHERE settings.company_id = _company_id;
  _local_today := COALESCE(_local_today, CURRENT_DATE);
  IF _effective_on > _local_today THEN RAISE EXCEPTION 'The effective date cannot be in the future'; END IF;

  SELECT * INTO _source
  FROM public.education_enrolments AS enrolment
  WHERE enrolment.company_id = _company_id AND enrolment.id = _source_enrolment_id
  FOR UPDATE;
  IF NOT FOUND OR _source.status <> 'active' THEN RAISE EXCEPTION 'Choose an active enrolment'; END IF;
  IF _effective_on < _source.enrolled_on THEN RAISE EXCEPTION 'The effective date cannot precede the enrolment date'; END IF;

  SELECT * INTO _student
  FROM public.education_students AS student
  WHERE student.company_id = _company_id AND student.id = _source.student_id
  FOR UPDATE;
  IF NOT FOUND OR _student.status <> 'active' OR _student.campus_id <> _source.campus_id THEN
    RAISE EXCEPTION 'The student does not have an active enrolment at this campus';
  END IF;

  SELECT count(*) INTO _active_enrolments
  FROM public.education_enrolments AS enrolment
  WHERE enrolment.company_id = _company_id
    AND enrolment.student_id = _source.student_id
    AND enrolment.status = 'active';
  IF _active_enrolments <> 1 THEN RAISE EXCEPTION 'Resolve other active enrolments before changing this student'; END IF;

  SELECT year.status INTO _source_year_status
  FROM public.education_academic_years AS year
  WHERE year.company_id = _company_id AND year.id = _source.academic_year_id;

  IF _event_type = 'withdrawal' THEN
    UPDATE public.education_enrolments
    SET status = 'withdrawn'
    WHERE company_id = _company_id AND id = _source.id;
    UPDATE public.education_students
    SET status = 'withdrawn'
    WHERE company_id = _company_id AND id = _student.id;
  ELSE
    IF _source_year_status <> 'active' THEN
      RAISE EXCEPTION 'Only active academic-year enrolments can be transferred';
    END IF;
    SELECT * INTO _destination_year
    FROM public.education_academic_years AS year
    WHERE year.company_id = _company_id AND year.id = _destination_year_id
    FOR UPDATE;
    IF NOT FOUND OR _destination_year.status <> 'active' OR _destination_year.campus_id IS NULL THEN
      RAISE EXCEPTION 'Choose an active academic year at the destination campus';
    END IF;
    IF _destination_year.campus_id = _source.campus_id THEN
      RAISE EXCEPTION 'Choose a different campus; use class placement for the current campus';
    END IF;
    IF _effective_on < _destination_year.starts_on OR _effective_on > _destination_year.ends_on THEN
      RAISE EXCEPTION 'The transfer date must fall within the destination academic year';
    END IF;
    SELECT campus.status INTO _destination_campus_status
    FROM public.education_campuses AS campus
    WHERE campus.company_id = _company_id AND campus.id = _destination_year.campus_id;
    IF _destination_campus_status <> 'active' THEN RAISE EXCEPTION 'Choose an active destination campus'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.education_enrolments AS enrolment
      WHERE enrolment.company_id = _company_id
        AND enrolment.student_id = _student.id
        AND enrolment.academic_year_id = _destination_year.id
    ) THEN
      RAISE EXCEPTION 'This student already has an enrolment in the destination academic year';
    END IF;

    UPDATE public.education_enrolments
    SET status = 'transferred'
    WHERE company_id = _company_id AND id = _source.id;
    INSERT INTO public.education_enrolments(
      company_id, student_id, campus_id, academic_year_id, enrolled_on, status, created_by
    )
    VALUES (
      _company_id, _student.id, _destination_year.campus_id, _destination_year.id,
      _effective_on, 'active', auth.uid()
    )
    RETURNING id INTO _destination_enrolment_id;
    UPDATE public.education_students
    SET campus_id = _destination_year.campus_id
    WHERE company_id = _company_id AND id = _student.id;

    IF _destination_class_id IS NOT NULL THEN
      PERFORM public.education_assign_student_class(
        _company_id,
        jsonb_build_object(
          'enrolment_id', _destination_enrolment_id,
          'class_section_id', _destination_class_id
        )
      );
    END IF;
  END IF;

  INSERT INTO public.education_student_lifecycle_events(
    company_id, student_id, event_type, from_enrolment_id, to_enrolment_id,
    from_campus_id, to_campus_id, from_academic_year_id, to_academic_year_id,
    from_class_section_id, to_class_section_id, effective_on, reason,
    request_id, request_hash, actor_id
  )
  VALUES (
    _company_id, _student.id, _event_type, _source.id, _destination_enrolment_id,
    _source.campus_id,
    CASE WHEN _event_type = 'transfer' THEN _destination_year.campus_id ELSE NULL END,
    _source.academic_year_id,
    CASE WHEN _event_type = 'transfer' THEN _destination_year.id ELSE NULL END,
    _source.class_section_id, _destination_class_id, _effective_on, _reason,
    _request_id, _request_hash, auth.uid()
  )
  RETURNING id INTO _event_id;

  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (
    _company_id,
    CASE WHEN _event_type = 'transfer' THEN 'student.transferred' ELSE 'student.withdrawn' END,
    'student',
    _student.id,
    jsonb_build_object(
      'lifecycle_event_id', _event_id,
      'from_enrolment_id', _source.id,
      'to_enrolment_id', _destination_enrolment_id,
      'effective_on', _effective_on
    )
  );

  RETURN jsonb_build_object(
    'id', _event_id,
    'status', _event_type,
    'event_type', _event_type,
    'student_id', _student.id,
    'enrolment_id', _destination_enrolment_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.education_student_lifecycle_workspace(
  _company_id UUID,
  _student_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _history JSONB;
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.view');
  IF NOT EXISTS (
    SELECT 1 FROM public.education_students AS student
    WHERE student.company_id = _company_id AND student.id = _student_id
  ) THEN
    RAISE EXCEPTION 'Student not found';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', event.id,
    'event_type', event.event_type,
    'effective_on', event.effective_on,
    'reason', event.reason,
    'from_campus', from_campus.name,
    'to_campus', to_campus.name,
    'from_academic_year', from_year.name,
    'to_academic_year', to_year.name,
    'from_class', from_class.name,
    'to_class', to_class.name,
    'from_enrolment_id', event.from_enrolment_id,
    'to_enrolment_id', event.to_enrolment_id,
    'created_at', event.created_at
  ) ORDER BY event.effective_on DESC, event.created_at DESC), '[]'::JSONB)
  INTO _history
  FROM public.education_student_lifecycle_events AS event
  JOIN public.education_campuses AS from_campus
    ON from_campus.company_id = event.company_id AND from_campus.id = event.from_campus_id
  LEFT JOIN public.education_campuses AS to_campus
    ON to_campus.company_id = event.company_id AND to_campus.id = event.to_campus_id
  JOIN public.education_academic_years AS from_year
    ON from_year.company_id = event.company_id AND from_year.id = event.from_academic_year_id
  LEFT JOIN public.education_academic_years AS to_year
    ON to_year.company_id = event.company_id AND to_year.id = event.to_academic_year_id
  LEFT JOIN public.education_class_sections AS from_class
    ON from_class.company_id = event.company_id AND from_class.id = event.from_class_section_id
  LEFT JOIN public.education_class_sections AS to_class
    ON to_class.company_id = event.company_id AND to_class.id = event.to_class_section_id
  WHERE event.company_id = _company_id AND event.student_id = _student_id;
  RETURN _history;
END;
$$;

REVOKE ALL ON FUNCTION public.education_change_student_lifecycle(UUID, JSONB),
  public.education_student_lifecycle_workspace(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_change_student_lifecycle(UUID, JSONB),
  public.education_student_lifecycle_workspace(UUID, UUID) TO authenticated;

COMMENT ON TABLE public.education_student_lifecycle_events IS
  'Company-scoped, append-only transfer and withdrawal history; direct client access is revoked.';
