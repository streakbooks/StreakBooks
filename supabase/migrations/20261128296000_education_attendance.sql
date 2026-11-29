SET LOCAL lock_timeout = '5s';

INSERT INTO public.role_permissions (role, permission)
SELECT role::public.company_role, permission
FROM (VALUES ('owner'), ('admin')) AS roles(role)
CROSS JOIN (VALUES ('education.attendance.view'), ('education.attendance.manage')) AS perms(permission)
ON CONFLICT DO NOTHING;

CREATE TABLE public.education_attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  class_section_id UUID NOT NULL,
  attendance_date DATE NOT NULL,
  marked_by UUID NOT NULL DEFAULT auth.uid(),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, class_section_id, attendance_date),
  FOREIGN KEY (company_id, class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.education_attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  session_id UUID NOT NULL,
  class_section_id UUID NOT NULL,
  enrolment_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, session_id, enrolment_id),
  UNIQUE (company_id, session_id, student_id),
  FOREIGN KEY (company_id, session_id)
    REFERENCES public.education_attendance_sessions(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, enrolment_id)
    REFERENCES public.education_enrolments(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, student_id)
    REFERENCES public.education_students(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX education_attendance_session_date_idx
  ON public.education_attendance_sessions(company_id, attendance_date DESC, class_section_id);
CREATE INDEX education_attendance_record_student_idx
  ON public.education_attendance_records(company_id, student_id, session_id);

ALTER TABLE public.education_attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_attendance_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_attendance_sessions, public.education_attendance_records
  FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_attendance_register(
  _company_id UUID, _class_section_id UUID, _attendance_date DATE
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class public.education_class_sections;
  _year public.education_academic_years;
  _session public.education_attendance_sessions;
  _company_timezone TEXT;
  _can_submit BOOLEAN;
BEGIN
  PERFORM public.education_require(_company_id, 'education.attendance.view');
  IF _attendance_date IS NULL THEN RAISE EXCEPTION 'Choose an attendance date'; END IF;
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _class_section_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class section not found'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _class.academic_year_id;
  IF NOT FOUND OR _attendance_date < _year.starts_on OR _attendance_date > _year.ends_on THEN
    RAISE EXCEPTION 'Attendance date must be within the class academic year';
  END IF;
  SELECT timezone INTO _company_timezone FROM public.education_settings WHERE company_id = _company_id;
  _company_timezone := COALESCE(NULLIF(_company_timezone, ''), 'UTC');
  _can_submit := _class.status = 'active' AND _year.status = 'active'
    AND _attendance_date <= (now() AT TIME ZONE _company_timezone)::DATE;
  SELECT * INTO _session FROM public.education_attendance_sessions
    WHERE company_id = _company_id AND class_section_id = _class.id
      AND attendance_date = _attendance_date;

  RETURN jsonb_build_object(
    'class_section_id', _class.id,
    'class_name', _class.name,
    'class_code', _class.code,
    'attendance_date', _attendance_date,
    'can_submit', _can_submit,
    'session_id', _session.id,
    'submitted_at', _session.submitted_at,
    'roster', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'enrolment_id', e.id, 'student_id', s.id, 'student_number', s.student_number,
        'first_name', s.first_name, 'last_name', s.last_name, 'status', r.status
      ) ORDER BY s.last_name, s.first_name, s.student_number)
      FROM public.education_enrolments e
      JOIN public.education_students s ON s.company_id = e.company_id AND s.id = e.student_id
      LEFT JOIN public.education_attendance_records r
        ON r.company_id = e.company_id AND r.session_id = _session.id AND r.enrolment_id = e.id
      WHERE e.company_id = _company_id AND e.class_section_id = _class.id AND e.status = 'active'
    ), '[]'::JSONB),
    'summary', COALESCE((
      SELECT jsonb_object_agg(status, count)
      FROM (
        SELECT r.status, count(*) AS count
        FROM public.education_attendance_records r
        WHERE r.company_id = _company_id AND r.session_id = _session.id
        GROUP BY r.status
      ) counts
    ), '{}'::JSONB)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_daily_attendance(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class_id UUID := NULLIF(_payload->>'class_section_id','')::UUID;
  _attendance_date DATE := NULLIF(_payload->>'attendance_date','')::DATE;
  _entries JSONB := _payload->'entries';
  _class public.education_class_sections;
  _year public.education_academic_years;
  _session public.education_attendance_sessions;
  _session_exists BOOLEAN := false;
  _company_timezone TEXT;
  _roster_count INTEGER;
  _entry_count INTEGER;
  _distinct_entry_count INTEGER;
  _changed_count INTEGER;
  _session_count INTEGER;
  _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.attendance.manage');
  PERFORM public.education_require(_company_id, 'education.attendance.view');
  IF _class_id IS NULL OR _attendance_date IS NULL THEN
    RAISE EXCEPTION 'Choose a class and attendance date';
  END IF;
  IF jsonb_typeof(_entries) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Attendance entries must be an array'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_entries) AS entry(enrolment_id UUID, status TEXT)
    WHERE entry.enrolment_id IS NULL OR entry.status IS NULL
      OR entry.status NOT IN ('present','absent','late','excused')
  ) THEN RAISE EXCEPTION 'Every student needs a valid attendance status'; END IF;

  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _class_id FOR UPDATE;
  IF NOT FOUND OR _class.status <> 'active' THEN RAISE EXCEPTION 'Choose an active class section'; END IF;
  SELECT * INTO _year FROM public.education_academic_years
    WHERE company_id = _company_id AND id = _class.academic_year_id;
  IF NOT FOUND OR _year.status <> 'active'
    OR _attendance_date < _year.starts_on OR _attendance_date > _year.ends_on THEN
    RAISE EXCEPTION 'Attendance requires an active academic year and a date within that year';
  END IF;
  SELECT timezone INTO _company_timezone FROM public.education_settings WHERE company_id = _company_id;
  _company_timezone := COALESCE(NULLIF(_company_timezone, ''), 'UTC');
  IF _attendance_date > (now() AT TIME ZONE _company_timezone)::DATE THEN
    RAISE EXCEPTION 'Attendance cannot be recorded for a future date';
  END IF;
  SELECT count(*) INTO _roster_count FROM public.education_enrolments
    WHERE company_id = _company_id AND class_section_id = _class.id AND status = 'active';
  IF _roster_count = 0 THEN RAISE EXCEPTION 'There are no active students in this class'; END IF;
  SELECT count(*), count(DISTINCT enrolment_id)
    INTO _entry_count, _distinct_entry_count
    FROM jsonb_to_recordset(_entries) AS entry(enrolment_id UUID, status TEXT);
  IF _entry_count <> _roster_count OR _distinct_entry_count <> _entry_count THEN
    RAISE EXCEPTION 'Submit exactly one attendance status for every active student';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_entries) AS entry(enrolment_id UUID, status TEXT)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.education_enrolments e
      WHERE e.company_id = _company_id AND e.id = entry.enrolment_id
        AND e.class_section_id = _class.id AND e.status = 'active'
    )
  ) THEN RAISE EXCEPTION 'Attendance roster changed; reload the register before saving'; END IF;

  SELECT * INTO _session FROM public.education_attendance_sessions
    WHERE company_id = _company_id AND class_section_id = _class.id
      AND attendance_date = _attendance_date FOR UPDATE;
  _session_exists := FOUND;
  IF NOT _session_exists THEN
    INSERT INTO public.education_attendance_sessions(
      company_id, class_section_id, attendance_date, marked_by
    ) VALUES (_company_id, _class.id, _attendance_date, auth.uid())
    RETURNING id INTO _id;
  ELSE
    _id := _session.id;
  END IF;

  SELECT count(*) INTO _changed_count
  FROM jsonb_to_recordset(_entries) AS entry(enrolment_id UUID, status TEXT)
  LEFT JOIN public.education_attendance_records r
    ON r.company_id = _company_id AND r.session_id = _id AND r.enrolment_id = entry.enrolment_id
  WHERE r.id IS NULL OR r.status IS DISTINCT FROM entry.status;
  IF _session_exists AND _changed_count = 0 THEN
    RETURN jsonb_build_object('id', _id, 'status', 'unchanged', 'changed_count', 0);
  END IF;

  INSERT INTO public.education_attendance_records(
    company_id, session_id, class_section_id, enrolment_id, student_id, status
  )
  SELECT _company_id, _id, _class.id, e.id, e.student_id, entry.status
  FROM jsonb_to_recordset(_entries) AS entry(enrolment_id UUID, status TEXT)
  JOIN public.education_enrolments e
    ON e.company_id = _company_id AND e.id = entry.enrolment_id
  ON CONFLICT (company_id, session_id, enrolment_id) DO UPDATE
    SET status = EXCLUDED.status, updated_at = now()
    WHERE public.education_attendance_records.status IS DISTINCT FROM EXCLUDED.status;
  GET DIAGNOSTICS _changed_count = ROW_COUNT;
  UPDATE public.education_attendance_sessions SET marked_by = auth.uid(), submitted_at = now(), updated_at = now()
    WHERE company_id = _company_id AND id = _id;
  SELECT count(*) INTO _session_count FROM public.education_attendance_records
    WHERE company_id = _company_id AND session_id = _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  SELECT _company_id,
    CASE WHEN _session_exists THEN 'attendance.corrected' ELSE 'attendance.recorded' END,
    'attendance_session', _id,
    jsonb_build_object(
      'class_section_id', _class.id, 'attendance_date', _attendance_date,
      'record_count', _session_count, 'changed_count', _changed_count,
      'present', count(*) FILTER (WHERE status = 'present'),
      'absent', count(*) FILTER (WHERE status = 'absent'),
      'late', count(*) FILTER (WHERE status = 'late'),
      'excused', count(*) FILTER (WHERE status = 'excused')
    )
  FROM public.education_attendance_records
  WHERE company_id = _company_id AND session_id = _id;
  RETURN jsonb_build_object('id', _id, 'status', 'submitted', 'changed_count', _changed_count);
END;
$$;

REVOKE ALL ON FUNCTION public.education_attendance_register(UUID, UUID, DATE),
  public.education_save_daily_attendance(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_attendance_register(UUID, UUID, DATE),
  public.education_save_daily_attendance(UUID, JSONB) TO authenticated;

COMMENT ON TABLE public.education_attendance_sessions IS
  'One submitted daily attendance register per company, class section and academic date.';
COMMENT ON TABLE public.education_attendance_records IS
  'Student attendance status records. Student names are returned only through the permission-checked attendance register RPC.';
