CREATE OR REPLACE FUNCTION public.education_add_student_guardian(_company_id UUID, _payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _student_id UUID;
  _guardian_id UUID;
  _relationship TEXT := COALESCE(NULLIF(trim(_payload->>'relationship'), ''), 'guardian');
  _full_name TEXT := trim(COALESCE(_payload->>'full_name', ''));
  _email TEXT := lower(trim(COALESCE(_payload->>'email', '')));
  _phone TEXT := NULLIF(trim(COALESCE(_payload->>'phone', '')), '');
  _link_created BOOLEAN := false;
  _rows BIGINT := 0;
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.view');
  PERFORM public.education_require(_company_id, 'education.students.manage');

  IF length(_full_name) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Enter a guardian name';
  END IF;
  IF length(_email) NOT BETWEEN 3 AND 320
    OR _email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Enter a valid guardian email';
  END IF;
  IF _phone IS NOT NULL AND length(_phone) > 40 THEN
    RAISE EXCEPTION 'Guardian phone must be 40 characters or fewer';
  END IF;
  IF _relationship NOT IN ('mother','father','guardian','stepparent','grandparent','foster_parent','other') THEN
    RAISE EXCEPTION 'Choose a valid guardian relationship';
  END IF;

  SELECT student.id INTO _student_id
  FROM public.education_students AS student
  WHERE student.company_id = _company_id
    AND student.id = NULLIF(_payload->>'student_id', '')::UUID
  FOR UPDATE;
  IF _student_id IS NULL THEN
    RAISE EXCEPTION 'Student not found';
  END IF;

  INSERT INTO public.education_guardians(company_id, full_name, email, phone, created_by)
  VALUES (_company_id, _full_name, _email, _phone, auth.uid())
  ON CONFLICT (company_id, email) DO NOTHING
  RETURNING id INTO _guardian_id;

  IF _guardian_id IS NULL THEN
    SELECT guardian.id INTO _guardian_id
    FROM public.education_guardians AS guardian
    WHERE guardian.company_id = _company_id AND guardian.email = _email;
  END IF;

  INSERT INTO public.education_student_guardians(
    company_id, student_id, guardian_id, relationship, is_primary, created_by
  )
  VALUES (_company_id, _student_id, _guardian_id, _relationship, false, auth.uid())
  ON CONFLICT (company_id, student_id, guardian_id) DO NOTHING;
  GET DIAGNOSTICS _rows = ROW_COUNT;
  _link_created := _rows > 0;

  IF _link_created THEN
    INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
    VALUES (
      _company_id,
      'guardian.linked',
      'student',
      _student_id,
      jsonb_build_object('relationship', _relationship, 'is_primary', false)
    );
  END IF;

  RETURN jsonb_build_object(
    'id', _guardian_id,
    'status', CASE WHEN _link_created THEN 'linked' ELSE 'unchanged' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.education_add_student_guardian(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_add_student_guardian(UUID, JSONB) TO authenticated;

COMMENT ON FUNCTION public.education_add_student_guardian(UUID, JSONB)
IS 'Links a company-scoped guardian contact to a student; this does not verify identity or grant portal access.';
