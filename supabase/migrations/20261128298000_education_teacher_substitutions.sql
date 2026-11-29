-- Date-specific teacher substitutions reuse canonical payroll employees and the recurring timetable.
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.education_teacher_substitutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  timetable_slot_id UUID NOT NULL,
  substitute_date DATE NOT NULL,
  original_teacher_employee_id UUID NOT NULL,
  substitute_employee_id UUID NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, timetable_slot_id, substitute_date),
  FOREIGN KEY (company_id, timetable_slot_id)
    REFERENCES public.education_timetable_slots(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, original_teacher_employee_id)
    REFERENCES public.payroll_employees(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, substitute_employee_id)
    REFERENCES public.payroll_employees(company_id, id) ON DELETE RESTRICT,
  CHECK (original_teacher_employee_id <> substitute_employee_id),
  CHECK (length(trim(reason)) BETWEEN 1 AND 500)
);

CREATE INDEX education_teacher_substitutions_date_idx
  ON public.education_teacher_substitutions(company_id, substitute_date, status);
ALTER TABLE public.education_teacher_substitutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_teacher_substitutions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.education_teacher_substitution_workspace(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _timezone TEXT;
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  PERFORM public.education_require(_company_id, 'payroll.view');
  SELECT timezone INTO _timezone FROM public.education_settings WHERE company_id = _company_id;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', x.id, 'timetable_slot_id', x.timetable_slot_id, 'substitute_date', x.substitute_date,
      'class_name', cls.name, 'subject_name', sub.name, 'starts_at', slot.starts_at,
      'ends_at', slot.ends_at, 'original_teacher_name', concat_ws(' ', original.first_name, original.last_name),
      'substitute_employee_id', x.substitute_employee_id,
      'substitute_teacher_name', concat_ws(' ', substitute.first_name, substitute.last_name),
      'reason', x.reason,
      'status', CASE WHEN x.status = 'scheduled'
        AND x.substitute_date < (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE
        THEN 'completed' ELSE x.status END
    ) ORDER BY x.substitute_date DESC, slot.starts_at, cls.name)
    FROM public.education_teacher_substitutions x
    JOIN public.education_timetable_slots slot
      ON slot.company_id = x.company_id AND slot.id = x.timetable_slot_id
    JOIN public.education_class_sections cls
      ON cls.company_id = slot.company_id AND cls.id = slot.class_section_id
    JOIN public.education_class_subjects assignment
      ON assignment.company_id = slot.company_id AND assignment.id = slot.class_subject_id
    JOIN public.education_subjects sub
      ON sub.company_id = assignment.company_id AND sub.id = assignment.subject_id
    JOIN public.payroll_employees original
      ON original.company_id = x.company_id AND original.id = x.original_teacher_employee_id
    JOIN public.payroll_employees substitute
      ON substitute.company_id = x.company_id AND substitute.id = x.substitute_employee_id
    WHERE x.company_id = _company_id
      AND x.substitute_date >= (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE - 30
  ), '[]'::JSONB));
END;
$$;

CREATE OR REPLACE FUNCTION public.education_save_teacher_substitution(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _slot_id UUID := NULLIF(_payload->>'timetable_slot_id','')::UUID;
  _date DATE := NULLIF(_payload->>'substitute_date','')::DATE;
  _employee_id UUID := NULLIF(_payload->>'substitute_employee_id','')::UUID;
  _reason TEXT := trim(COALESCE(_payload->>'reason',''));
  _status TEXT := COALESCE(NULLIF(_payload->>'status',''),'scheduled');
  _slot RECORD;
  _existing public.education_teacher_substitutions;
  _timezone TEXT;
  _today DATE;
  _id UUID;
  _existing_found BOOLEAN := false;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  PERFORM public.education_require(_company_id, 'payroll.view');
  IF _status NOT IN ('scheduled','cancelled') THEN RAISE EXCEPTION 'Choose a valid substitution status'; END IF;
  IF _slot_id IS NULL OR _date IS NULL THEN RAISE EXCEPTION 'Choose a scheduled class period and date'; END IF;
  SELECT timezone INTO _timezone FROM public.education_settings WHERE company_id = _company_id;
  _today := (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE;
  IF _date < _today THEN RAISE EXCEPTION 'Substitutions can only be changed for today or a future date'; END IF;

  -- One lock per organisation/date serialises overlapping replacement assignments.
  PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::TEXT || ':substitution:' || _date::TEXT, 0));
  SELECT slot.id, slot.day_of_week, slot.starts_at, slot.ends_at, slot.class_section_id,
    slot.class_subject_id, assignment.teacher_employee_id AS original_teacher_id,
    class_row.status AS class_status, class_row.academic_year_id, year_row.starts_on, year_row.ends_on
  INTO _slot
  FROM public.education_timetable_slots slot
  JOIN public.education_class_subjects assignment
    ON assignment.company_id = slot.company_id AND assignment.id = slot.class_subject_id
  JOIN public.education_class_sections class_row
    ON class_row.company_id = slot.company_id AND class_row.id = slot.class_section_id
  JOIN public.education_academic_years year_row
    ON year_row.company_id = class_row.company_id AND year_row.id = class_row.academic_year_id
  WHERE slot.company_id = _company_id AND slot.id = _slot_id
  FOR UPDATE OF class_row, assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'Timetable period not found in this organisation'; END IF;
  IF _slot.class_status <> 'active' OR _date NOT BETWEEN _slot.starts_on AND _slot.ends_on THEN
    RAISE EXCEPTION 'Choose a period in an active class and academic year';
  END IF;
  IF EXTRACT(ISODOW FROM _date)::INTEGER <> _slot.day_of_week THEN
    RAISE EXCEPTION 'The selected date does not match this period weekday';
  END IF;

  SELECT * INTO _existing FROM public.education_teacher_substitutions
    WHERE company_id = _company_id AND timetable_slot_id = _slot_id AND substitute_date = _date FOR UPDATE;
  _existing_found := FOUND;
  IF _status = 'cancelled' THEN
    IF NOT _existing_found OR _existing.status <> 'scheduled' THEN RAISE EXCEPTION 'Choose a scheduled substitution to cancel'; END IF;
    UPDATE public.education_teacher_substitutions SET status = 'cancelled', updated_by = auth.uid(), updated_at = now()
      WHERE company_id = _company_id AND id = _existing.id;
    INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (_company_id, 'teacher_substitution.cancelled', 'teacher_substitution', _existing.id,
      jsonb_build_object('timetable_slot_id', _slot_id, 'substitute_date', _date));
    RETURN jsonb_build_object('id', _existing.id, 'status', 'cancelled');
  END IF;
  IF _employee_id IS NULL OR _slot.original_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Choose a period with an assigned teacher and an active substitute';
  END IF;
  IF _employee_id = _slot.original_teacher_id THEN RAISE EXCEPTION 'Choose a different teacher as the substitute'; END IF;
  IF length(_reason) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Enter a reason for the substitution'; END IF;

  PERFORM 1 FROM public.payroll_employees
    WHERE company_id = _company_id AND id = _employee_id AND status = 'active' AND archived_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active payroll employee in this organisation'; END IF;
  IF EXISTS (SELECT 1 FROM public.hr_leave_requests leave_row
    WHERE leave_row.company_id = _company_id AND leave_row.employee_id = _employee_id
      AND leave_row.status = 'approved' AND _date BETWEEN leave_row.start_date AND leave_row.end_date) THEN
    RAISE EXCEPTION 'The selected substitute has approved leave on this date';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_timetable_slots other_slot
    JOIN public.education_class_subjects other_assignment
      ON other_assignment.company_id = other_slot.company_id AND other_assignment.id = other_slot.class_subject_id
    LEFT JOIN public.education_teacher_substitutions other_substitution
      ON other_substitution.company_id = other_slot.company_id
      AND other_substitution.timetable_slot_id = other_slot.id
      AND other_substitution.substitute_date = _date AND other_substitution.status = 'scheduled'
    WHERE other_slot.company_id = _company_id AND other_slot.id <> _slot_id
      AND other_slot.day_of_week = _slot.day_of_week
      AND COALESCE(other_substitution.substitute_employee_id, other_assignment.teacher_employee_id) = _employee_id
      AND other_slot.starts_at < _slot.ends_at AND other_slot.ends_at > _slot.starts_at
  ) THEN RAISE EXCEPTION 'The substitute already has an overlapping class period on this date'; END IF;

  IF _existing_found AND _existing.status = 'scheduled' AND _existing.substitute_employee_id = _employee_id
    AND _existing.reason = _reason THEN
    RETURN jsonb_build_object('id', _existing.id, 'status', 'unchanged');
  END IF;
  INSERT INTO public.education_teacher_substitutions(company_id, timetable_slot_id, substitute_date,
    original_teacher_employee_id, substitute_employee_id, reason, status, created_by, updated_by)
  VALUES (_company_id, _slot_id, _date, _slot.original_teacher_id, _employee_id, _reason, 'scheduled', auth.uid(), auth.uid())
  ON CONFLICT (company_id, timetable_slot_id, substitute_date) DO UPDATE SET
    original_teacher_employee_id = EXCLUDED.original_teacher_employee_id,
    substitute_employee_id = EXCLUDED.substitute_employee_id, reason = EXCLUDED.reason,
    status = 'scheduled', updated_by = auth.uid(), updated_at = now()
  RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'teacher_substitution.scheduled', 'teacher_substitution', _id,
    jsonb_build_object('timetable_slot_id', _slot_id, 'substitute_date', _date));
  RETURN jsonb_build_object('id', _id, 'status', 'scheduled');
END;
$$;

-- A recurring period cannot be added over an already planned one-off substitute assignment.
CREATE OR REPLACE FUNCTION public.education_guard_slot_substitution_conflict()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _teacher_id UUID;
  _old_slot_id UUID;
  _timezone TEXT;
  _today DATE;
BEGIN
  IF TG_OP = 'UPDATE' THEN _old_slot_id := OLD.id; END IF;
  SELECT timezone INTO _timezone FROM public.education_settings WHERE company_id = NEW.company_id;
  _today := (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE;
  SELECT teacher_employee_id INTO _teacher_id FROM public.education_class_subjects
    WHERE company_id = NEW.company_id AND id = NEW.class_subject_id;
  IF _teacher_id IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.education_teacher_substitutions x
    WHERE x.company_id = NEW.company_id AND x.status = 'scheduled'
      AND x.substitute_date >= _today
      AND x.substitute_employee_id = _teacher_id
      AND EXTRACT(ISODOW FROM x.substitute_date)::INTEGER = NEW.day_of_week
      AND x.timetable_slot_id IS DISTINCT FROM _old_slot_id
      AND NEW.starts_at < (SELECT ends_at FROM public.education_timetable_slots
        WHERE company_id = x.company_id AND id = x.timetable_slot_id)
      AND NEW.ends_at > (SELECT starts_at FROM public.education_timetable_slots
        WHERE company_id = x.company_id AND id = x.timetable_slot_id)
  ) THEN RAISE EXCEPTION 'This recurring period conflicts with a scheduled teacher substitution'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER education_timetable_substitution_guard
  BEFORE INSERT OR UPDATE OF class_subject_id, day_of_week, starts_at, ends_at
  ON public.education_timetable_slots
  FOR EACH ROW EXECUTE FUNCTION public.education_guard_slot_substitution_conflict();

CREATE OR REPLACE FUNCTION public.education_guard_teacher_assignment_substitution_conflict()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _timezone TEXT;
  _today DATE;
BEGIN
  IF NEW.teacher_employee_id IS NULL
    OR NEW.teacher_employee_id IS NOT DISTINCT FROM OLD.teacher_employee_id THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.payroll_employees
    WHERE company_id = NEW.company_id AND id = NEW.teacher_employee_id AND status = 'active'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active teacher in this organisation'; END IF;
  SELECT timezone INTO _timezone FROM public.education_settings WHERE company_id = NEW.company_id;
  _today := (now() AT TIME ZONE COALESCE(NULLIF(_timezone,''),'UTC'))::DATE;
  IF EXISTS (
    SELECT 1 FROM public.education_timetable_slots candidate
    JOIN public.education_timetable_slots other_slot
      ON other_slot.company_id = candidate.company_id AND other_slot.id <> candidate.id
      AND other_slot.day_of_week = candidate.day_of_week
      AND other_slot.starts_at < candidate.ends_at AND other_slot.ends_at > candidate.starts_at
    LEFT JOIN public.education_teacher_substitutions other_substitution
      ON other_substitution.company_id = other_slot.company_id
      AND other_substitution.timetable_slot_id = other_slot.id
      AND other_substitution.status = 'scheduled'
      AND other_substitution.substitute_date >= _today
      AND EXTRACT(ISODOW FROM other_substitution.substitute_date)::INTEGER = other_slot.day_of_week
    WHERE candidate.company_id = NEW.company_id AND candidate.class_subject_id = NEW.id
      AND other_substitution.id IS NOT NULL
      AND other_substitution.substitute_employee_id = NEW.teacher_employee_id
  ) THEN RAISE EXCEPTION 'The teacher assignment conflicts with a scheduled substitution'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER education_class_subject_substitution_guard
  BEFORE UPDATE OF teacher_employee_id ON public.education_class_subjects
  FOR EACH ROW EXECUTE FUNCTION public.education_guard_teacher_assignment_substitution_conflict();

REVOKE ALL ON FUNCTION public.education_teacher_substitution_workspace(UUID),
  public.education_save_teacher_substitution(UUID, JSONB),
  public.education_guard_slot_substitution_conflict(),
  public.education_guard_teacher_assignment_substitution_conflict() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_teacher_substitution_workspace(UUID),
  public.education_save_teacher_substitution(UUID, JSONB) TO authenticated;

COMMENT ON TABLE public.education_teacher_substitutions IS
  'Date-specific replacement teachers for recurring lessons; employee availability and identity use canonical Payroll and HR records.';
