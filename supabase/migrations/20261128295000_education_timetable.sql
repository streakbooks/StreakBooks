SET LOCAL lock_timeout = '5s';

CREATE TABLE public.education_classrooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  campus_id UUID NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, campus_id, code),
  FOREIGN KEY (company_id, campus_id)
    REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX education_class_subjects_company_id_pair_idx
  ON public.education_class_subjects(company_id, id);

CREATE TABLE public.education_timetable_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  class_section_id UUID NOT NULL,
  class_subject_id UUID NOT NULL,
  classroom_id UUID,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  starts_at TIME NOT NULL,
  ends_at TIME NOT NULL,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, class_subject_id, day_of_week, starts_at),
  FOREIGN KEY (company_id, class_section_id)
    REFERENCES public.education_class_sections(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, class_subject_id)
    REFERENCES public.education_class_subjects(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, classroom_id)
    REFERENCES public.education_classrooms(company_id, id) ON DELETE RESTRICT,
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at BETWEEN INTERVAL '15 minutes' AND INTERVAL '4 hours')
);

CREATE INDEX education_timetable_day_idx
  ON public.education_timetable_slots(company_id, day_of_week, starts_at);
CREATE INDEX education_timetable_class_idx
  ON public.education_timetable_slots(company_id, class_section_id, day_of_week, starts_at);
CREATE INDEX education_timetable_room_idx
  ON public.education_timetable_slots(company_id, classroom_id, day_of_week, starts_at)
  WHERE classroom_id IS NOT NULL;

ALTER TABLE public.education_classrooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_timetable_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_classrooms, public.education_timetable_slots FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_create_classroom(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _campus_id UUID := NULLIF(_payload->>'campus_id','')::UUID;
  _code TEXT := upper(trim(COALESCE(_payload->>'code','')));
  _name TEXT := trim(COALESCE(_payload->>'name',''));
  _capacity INTEGER := NULLIF(_payload->>'capacity','')::INTEGER;
  _campus public.education_campuses;
  _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _campus FROM public.education_campuses
    WHERE company_id = _company_id AND id = _campus_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active campus in this organisation'; END IF;
  IF length(_code) NOT BETWEEN 1 AND 24 OR length(_name) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Enter a valid classroom code and name';
  END IF;
  IF _capacity IS NULL OR _capacity NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Classroom capacity must be from 1 to 2000';
  END IF;
  INSERT INTO public.education_classrooms(company_id, campus_id, code, name, capacity, created_by)
    VALUES (_company_id, _campus_id, _code, _name, _capacity, auth.uid())
    RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'classroom.created', 'classroom', _id,
      jsonb_build_object('campus_id', _campus_id, 'code', _code, 'capacity', _capacity));
  RETURN jsonb_build_object('id', _id, 'status', 'active');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_create_timetable_slot(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _class_subject_id UUID := NULLIF(_payload->>'class_subject_id','')::UUID;
  _day SMALLINT := NULLIF(_payload->>'day_of_week','')::SMALLINT;
  _starts TIME := NULLIF(_payload->>'starts_at','')::TIME;
  _ends TIME := NULLIF(_payload->>'ends_at','')::TIME;
  _room_id UUID := NULLIF(_payload->>'classroom_id','')::UUID;
  _assignment public.education_class_subjects;
  _class public.education_class_sections;
  _room public.education_classrooms;
  _teacher_id UUID;
  _active_students INTEGER;
  _period_count INTEGER;
  _slot_id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  IF _class_subject_id IS NULL OR _day IS NULL OR _day NOT BETWEEN 1 AND 7 OR _starts IS NULL OR _ends IS NULL THEN
    RAISE EXCEPTION 'Choose a class subject, weekday and valid start/end times';
  END IF;
  IF _ends <= _starts OR _ends - _starts NOT BETWEEN INTERVAL '15 minutes' AND INTERVAL '4 hours' THEN
    RAISE EXCEPTION 'A timetable period must last from 15 minutes to 4 hours';
  END IF;
  SELECT * INTO _assignment FROM public.education_class_subjects
    WHERE company_id = _company_id AND id = _class_subject_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class subject assignment not found'; END IF;
  SELECT * INTO _class FROM public.education_class_sections
    WHERE company_id = _company_id AND id = _assignment.class_section_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Class section not found'; END IF;
  _teacher_id := _assignment.teacher_employee_id;
  IF _teacher_id IS NOT NULL THEN
    PERFORM public.education_require(_company_id, 'payroll.view');
    PERFORM 1 FROM public.payroll_employees
      WHERE company_id = _company_id AND id = _teacher_id AND status = 'active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'The assigned teacher is no longer active'; END IF;
  END IF;
  IF _class.status <> 'active' THEN RAISE EXCEPTION 'Choose a subject in an active class section'; END IF;
  IF _room_id IS NOT NULL THEN
    SELECT * INTO _room FROM public.education_classrooms
      WHERE company_id = _company_id AND id = _room_id FOR UPDATE;
    IF NOT FOUND OR _room.status <> 'active' OR _room.campus_id <> _class.campus_id THEN
      RAISE EXCEPTION 'Choose an active classroom at the class campus';
    END IF;
    SELECT count(*) INTO _active_students FROM public.education_enrolments
      WHERE company_id = _company_id AND class_section_id = _class.id AND status = 'active';
    IF _active_students > _room.capacity THEN RAISE EXCEPTION 'Classroom capacity is below active class enrolment'; END IF;
  END IF;

  SELECT count(*) INTO _period_count FROM public.education_timetable_slots
    WHERE company_id = _company_id AND class_subject_id = _class_subject_id;
  IF _period_count >= _assignment.weekly_periods THEN
    RAISE EXCEPTION 'All weekly periods for this class subject are already scheduled';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_timetable_slots s
    WHERE s.company_id = _company_id AND s.day_of_week = _day
      AND s.class_section_id = _class.id AND s.starts_at < _ends AND s.ends_at > _starts
  ) THEN RAISE EXCEPTION 'The class already has a lesson during that time'; END IF;
  IF _teacher_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.education_timetable_slots s
    JOIN public.education_class_subjects cs
      ON cs.company_id = s.company_id AND cs.id = s.class_subject_id
    WHERE s.company_id = _company_id AND s.day_of_week = _day
      AND cs.teacher_employee_id = _teacher_id AND s.starts_at < _ends AND s.ends_at > _starts
  ) THEN RAISE EXCEPTION 'The assigned teacher has another lesson during that time'; END IF;
  IF _room_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.education_timetable_slots s
    WHERE s.company_id = _company_id AND s.day_of_week = _day AND s.classroom_id = _room_id
      AND s.starts_at < _ends AND s.ends_at > _starts
  ) THEN RAISE EXCEPTION 'The classroom is already booked during that time'; END IF;

  INSERT INTO public.education_timetable_slots(
    company_id, class_section_id, class_subject_id, classroom_id,
    day_of_week, starts_at, ends_at, created_by
  ) VALUES (_company_id, _class.id, _class_subject_id, _room_id, _day, _starts, _ends, auth.uid())
  RETURNING id INTO _slot_id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'timetable_slot.created', 'timetable_slot', _slot_id,
      jsonb_build_object('class_section_id', _class.id, 'class_subject_id', _class_subject_id,
        'classroom_id', _room_id, 'day_of_week', _day, 'starts_at', _starts, 'ends_at', _ends));
  RETURN jsonb_build_object('id', _slot_id, 'status', 'scheduled');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_delete_timetable_slot(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _slot public.education_timetable_slots;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _slot FROM public.education_timetable_slots
    WHERE company_id = _company_id AND id = NULLIF(_payload->>'slot_id','')::UUID FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Timetable slot not found'; END IF;
  DELETE FROM public.education_timetable_slots WHERE company_id = _company_id AND id = _slot.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'timetable_slot.deleted', 'timetable_slot', _slot.id,
      jsonb_build_object('class_section_id', _slot.class_section_id,
        'class_subject_id', _slot.class_subject_id, 'day_of_week', _slot.day_of_week));
  RETURN jsonb_build_object('id', _slot.id, 'status', 'deleted');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_timetable(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _can_view_payroll BOOLEAN;
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  _can_view_payroll := public.has_company_permission(_company_id, 'payroll.view');
  RETURN jsonb_build_object(
    'classrooms', COALESCE((SELECT jsonb_agg(to_jsonb(r) - 'created_by' ORDER BY c.name, r.name)
      FROM public.education_classrooms r
      JOIN public.education_campuses c ON c.company_id = r.company_id AND c.id = r.campus_id
      WHERE r.company_id = _company_id), '[]'::jsonb),
    'slots', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'class_section_id', s.class_section_id, 'class_name', cs.name,
      'class_code', cs.code, 'class_subject_id', s.class_subject_id,
      'subject_name', sub.name, 'subject_code', sub.code,
      'teacher_name', CASE WHEN _can_view_payroll AND e.id IS NOT NULL THEN concat_ws(' ', e.first_name, e.last_name) ELSE NULL END,
      'classroom_id', s.classroom_id, 'classroom_name', r.name,
      'day_of_week', s.day_of_week, 'starts_at', s.starts_at, 'ends_at', s.ends_at
    ) ORDER BY s.day_of_week, s.starts_at, cs.name)
      FROM public.education_timetable_slots s
      JOIN public.education_class_sections cs ON cs.company_id = s.company_id AND cs.id = s.class_section_id
      JOIN public.education_class_subjects csub ON csub.company_id = s.company_id AND csub.id = s.class_subject_id
      JOIN public.education_subjects sub ON sub.company_id = csub.company_id AND sub.id = csub.subject_id
      LEFT JOIN public.payroll_employees e ON e.company_id = csub.company_id AND e.id = csub.teacher_employee_id
      LEFT JOIN public.education_classrooms r ON r.company_id = s.company_id AND r.id = s.classroom_id
      WHERE s.company_id = _company_id), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.education_create_classroom(UUID, JSONB),
  public.education_create_timetable_slot(UUID, JSONB),
  public.education_delete_timetable_slot(UUID, JSONB),
  public.education_timetable(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_create_classroom(UUID, JSONB),
  public.education_create_timetable_slot(UUID, JSONB),
  public.education_delete_timetable_slot(UUID, JSONB),
  public.education_timetable(UUID) TO authenticated;

COMMENT ON TABLE public.education_classrooms IS
  'Company-scoped school rooms with campus and physical capacity; mutations use permission-checked RPCs.';
COMMENT ON TABLE public.education_timetable_slots IS
  'Recurring weekly lesson periods. Class, teacher and room overlaps are rejected by the serialised timetable RPC.';

CREATE OR REPLACE FUNCTION public.education_validate_timetable_teacher_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.teacher_employee_id IS NULL OR NEW.teacher_employee_id IS NOT DISTINCT FROM OLD.teacher_employee_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_timetable_slots ours
    JOIN public.education_timetable_slots other
      ON other.company_id = ours.company_id AND other.day_of_week = ours.day_of_week
      AND other.id <> ours.id AND other.starts_at < ours.ends_at AND other.ends_at > ours.starts_at
    JOIN public.education_class_subjects other_cs
      ON other_cs.company_id = other.company_id AND other_cs.id = other.class_subject_id
    WHERE ours.company_id = NEW.company_id AND ours.class_subject_id = NEW.id
      AND other_cs.teacher_employee_id = NEW.teacher_employee_id
  ) THEN RAISE EXCEPTION 'The assigned teacher already has an overlapping timetable period'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER education_class_subject_teacher_timetable_guard
  BEFORE UPDATE OF teacher_employee_id ON public.education_class_subjects
  FOR EACH ROW EXECUTE FUNCTION public.education_validate_timetable_teacher_change();

CREATE OR REPLACE FUNCTION public.education_validate_timetable_period_count()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _scheduled INTEGER;
BEGIN
  IF NEW.weekly_periods >= OLD.weekly_periods THEN RETURN NEW; END IF;
  SELECT count(*) INTO _scheduled FROM public.education_timetable_slots
    WHERE company_id = NEW.company_id AND class_subject_id = NEW.id;
  IF _scheduled > NEW.weekly_periods THEN
    RAISE EXCEPTION 'Remove excess timetable periods before lowering the weekly subject load';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER education_class_subject_timetable_period_guard
  BEFORE UPDATE OF weekly_periods ON public.education_class_subjects
  FOR EACH ROW EXECUTE FUNCTION public.education_validate_timetable_period_count();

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
    IF EXISTS (
      SELECT 1 FROM public.education_timetable_slots s
      JOIN public.education_classrooms r ON r.company_id = s.company_id AND r.id = s.classroom_id
      WHERE s.company_id = _company_id AND s.class_section_id = _class.id AND r.capacity <= _occupied
    ) THEN RAISE EXCEPTION 'A scheduled classroom is at capacity'; END IF;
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
