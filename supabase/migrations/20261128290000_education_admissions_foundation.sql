-- Education Management foundation: institution setup, admissions, students and enrolment.
-- Financial posting is deliberately absent until fee accounting is implemented through the
-- authorised StreakBooks posting engine in a later migration.

INSERT INTO public.role_permissions (role, permission)
SELECT role::public.company_role, permission
FROM (VALUES ('owner'), ('admin')) AS roles(role)
CROSS JOIN (VALUES
  ('education.view'),
  ('education.settings.manage'),
  ('education.academics.manage'),
  ('education.admissions.view'),
  ('education.admissions.manage'),
  ('education.students.view'),
  ('education.students.manage'),
  ('education.export'),
  ('education.sensitive.view')
) AS perms(permission)
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role, permission)
SELECT 'accountant'::public.company_role, permission
FROM (VALUES
  ('education.view'), ('education.export')
) AS perms(permission)
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role, permission)
SELECT 'bookkeeper'::public.company_role, permission
FROM (VALUES ('education.view')) AS perms(permission)
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role, permission)
SELECT 'staff'::public.company_role, permission
FROM (VALUES ('education.view')) AS perms(permission)
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role, permission)
SELECT 'read_only'::public.company_role, permission
FROM (VALUES ('education.view'), ('education.export')) AS perms(permission)
ON CONFLICT DO NOTHING;

CREATE TABLE public.education_settings (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  institution_name TEXT NOT NULL,
  institution_kind TEXT NOT NULL DEFAULT 'school'
    CHECK (institution_kind IN ('preschool','school','college','university','training_centre','academy','other')),
  country_code CHAR(2) NOT NULL,
  base_currency CHAR(3) NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_by UUID,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(institution_name)) BETWEEN 1 AND 160)
);

CREATE TABLE public.education_campuses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, code),
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 160)
);

CREATE TABLE public.education_academic_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  campus_id UUID,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, campus_id, code),
  FOREIGN KEY (company_id, campus_id) REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  CHECK (starts_on < ends_on),
  CHECK (length(trim(code)) BETWEEN 1 AND 24),
  CHECK (length(trim(name)) BETWEEN 1 AND 160)
);

CREATE UNIQUE INDEX education_academic_years_one_active_per_scope
  ON public.education_academic_years (company_id, COALESCE(campus_id, '00000000-0000-0000-0000-000000000000'::UUID))
  WHERE status = 'active';

CREATE TABLE public.education_admissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  campus_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  application_number TEXT NOT NULL,
  idempotency_key UUID NOT NULL,
  applicant_first_name TEXT NOT NULL,
  applicant_last_name TEXT NOT NULL,
  date_of_birth DATE,
  applicant_email TEXT,
  applicant_phone TEXT,
  guardian_name TEXT NOT NULL,
  guardian_email TEXT NOT NULL,
  guardian_phone TEXT,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','under_review','waitlisted','offered','accepted','rejected','enrolled','withdrawn')),
  submitted_on DATE NOT NULL DEFAULT CURRENT_DATE,
  decision_note TEXT,
  decided_by UUID,
  decided_at TIMESTAMPTZ,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, application_number),
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, campus_id) REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, academic_year_id) REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(applicant_first_name)) BETWEEN 1 AND 100),
  CHECK (length(trim(applicant_last_name)) BETWEEN 1 AND 100),
  CHECK (length(trim(guardian_name)) BETWEEN 1 AND 160),
  CHECK (length(trim(guardian_email)) BETWEEN 3 AND 320)
);

CREATE INDEX education_admissions_queue_idx
  ON public.education_admissions (company_id, campus_id, academic_year_id, status, submitted_on DESC);

CREATE TABLE public.education_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  campus_id UUID NOT NULL,
  student_number TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  preferred_name TEXT,
  date_of_birth DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn','graduated','transferred')),
  source_admission_id UUID,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, student_number),
  UNIQUE (company_id, source_admission_id),
  FOREIGN KEY (company_id, campus_id) REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, source_admission_id) REFERENCES public.education_admissions(company_id, id) ON DELETE RESTRICT,
  CHECK (length(trim(student_number)) BETWEEN 1 AND 32),
  CHECK (length(trim(first_name)) BETWEEN 1 AND 100),
  CHECK (length(trim(last_name)) BETWEEN 1 AND 100)
);

CREATE TABLE public.education_guardians (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, email),
  CHECK (length(trim(full_name)) BETWEEN 1 AND 160),
  CHECK (length(trim(email)) BETWEEN 3 AND 320)
);

CREATE TABLE public.education_student_guardians (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  guardian_id UUID NOT NULL,
  relationship TEXT NOT NULL DEFAULT 'guardian'
    CHECK (relationship IN ('mother','father','guardian','stepparent','grandparent','foster_parent','other')),
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, student_id, guardian_id),
  FOREIGN KEY (company_id, student_id) REFERENCES public.education_students(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, guardian_id) REFERENCES public.education_guardians(company_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX education_student_guardians_one_primary_idx
  ON public.education_student_guardians (company_id, student_id)
  WHERE is_primary;

CREATE TABLE public.education_enrolments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  campus_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  enrolled_on DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','withdrawn','transferred')),
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, student_id, academic_year_id),
  FOREIGN KEY (company_id, student_id) REFERENCES public.education_students(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, campus_id) REFERENCES public.education_campuses(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, academic_year_id) REFERENCES public.education_academic_years(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.education_counters (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('application','student')),
  last_value BIGINT NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (company_id, kind)
);

CREATE TABLE public.education_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL DEFAULT auth.uid(),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX education_students_directory_idx ON public.education_students (company_id, campus_id, status, last_name, first_name);
CREATE INDEX education_enrolments_year_idx ON public.education_enrolments (company_id, academic_year_id, status);
CREATE INDEX education_audit_company_created_idx ON public.education_audit_log (company_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.education_require(_company_id UUID, _permission TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.is_company_member(_company_id) THEN RAISE EXCEPTION 'You do not have access to that organisation'; END IF;
  IF NOT public.has_company_permission(_company_id, _permission) THEN RAISE EXCEPTION 'Missing permission %', _permission; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.education_next_number(_company_id UUID, _kind TEXT, _prefix TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _next BIGINT;
BEGIN
  INSERT INTO public.education_counters(company_id, kind, last_value) VALUES (_company_id, _kind, 1)
  ON CONFLICT (company_id, kind) DO UPDATE SET last_value = education_counters.last_value + 1
  RETURNING last_value INTO _next;
  RETURN _prefix || to_char(_next, 'FM000000');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_workspace(_company_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _result JSONB;
BEGIN
  PERFORM public.education_require(_company_id, 'education.view');
  SELECT jsonb_build_object(
    'settings', CASE WHEN public.has_company_permission(_company_id, 'education.view') THEN (SELECT to_jsonb(s) - 'created_by' - 'updated_by' FROM public.education_settings s WHERE company_id = _company_id) ELSE NULL END,
    'campuses', CASE WHEN public.has_company_permission(_company_id, 'education.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'created_by' ORDER BY c.name) FROM public.education_campuses c WHERE company_id = _company_id), '[]'::jsonb) ELSE '[]'::jsonb END,
    'academic_years', CASE WHEN public.has_company_permission(_company_id, 'education.view') THEN COALESCE((SELECT jsonb_agg(to_jsonb(y) - 'created_by' ORDER BY y.starts_on DESC) FROM public.education_academic_years y WHERE company_id = _company_id), '[]'::jsonb) ELSE '[]'::jsonb END,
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

CREATE OR REPLACE FUNCTION public.education_save_settings(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.settings.manage');
  IF length(trim(COALESCE(_payload->>'institution_name',''))) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Institution name is required'; END IF;
  IF upper(COALESCE(_payload->>'country_code','')) !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'Choose a valid ISO country code'; END IF;
  IF upper(_payload->>'base_currency') !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Choose a valid ISO currency code'; END IF;
  INSERT INTO public.education_settings(company_id, institution_name, institution_kind, country_code, base_currency, timezone, created_by, updated_by)
  VALUES (_company_id, trim(_payload->>'institution_name'), COALESCE(_payload->>'institution_kind','school'), upper(_payload->>'country_code'), upper(_payload->>'base_currency'), COALESCE(NULLIF(_payload->>'timezone',''),'UTC'), auth.uid(), auth.uid())
  ON CONFLICT (company_id) DO UPDATE SET institution_name = excluded.institution_name, institution_kind = excluded.institution_kind,
    country_code = excluded.country_code, base_currency = excluded.base_currency, timezone = excluded.timezone, updated_by = auth.uid(), updated_at = now()
  RETURNING company_id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'settings.updated', 'settings', _id, jsonb_build_object('institution_kind', _payload->>'institution_kind'));
  RETURN jsonb_build_object('id', _id, 'status', 'saved');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_create_campus(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.settings.manage');
  INSERT INTO public.education_campuses(company_id, code, name, created_by)
  VALUES (_company_id, upper(trim(_payload->>'code')), trim(_payload->>'name'), auth.uid()) RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id)
  VALUES (_company_id, 'campus.created', 'campus', _id);
  RETURN jsonb_build_object('id', _id, 'status', 'active');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_create_academic_year(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID; _campus UUID;
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  _campus := NULLIF(_payload->>'campus_id','')::UUID;
  IF NOT EXISTS (SELECT 1 FROM public.education_campuses WHERE company_id = _company_id AND id = _campus AND status = 'active') THEN RAISE EXCEPTION 'Choose an active campus in this organisation'; END IF;
  IF (_payload->>'starts_on')::DATE >= (_payload->>'ends_on')::DATE THEN RAISE EXCEPTION 'Academic year end must follow its start'; END IF;
  INSERT INTO public.education_academic_years(company_id, campus_id, code, name, starts_on, ends_on, created_by)
  VALUES (_company_id, _campus, upper(trim(_payload->>'code')), trim(_payload->>'name'), (_payload->>'starts_on')::DATE, (_payload->>'ends_on')::DATE, auth.uid()) RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id)
  VALUES (_company_id, 'academic_year.created', 'academic_year', _id);
  RETURN jsonb_build_object('id', _id, 'status', 'draft');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_set_academic_year_status(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _year public.education_academic_years; _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.academics.manage');
  SELECT * INTO _year FROM public.education_academic_years WHERE id = (_payload->>'academic_year_id')::UUID AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Academic year not found'; END IF;
  IF _status IS NULL OR _status NOT IN ('active','closed')
    OR (_status = 'active' AND _year.status <> 'draft')
    OR (_status = 'closed' AND _year.status <> 'active') THEN
    RAISE EXCEPTION 'Unsupported academic year transition';
  END IF;
  IF _status = 'active' AND EXISTS (
    SELECT 1 FROM public.education_academic_years y WHERE y.company_id = _company_id AND y.id <> _year.id AND y.status = 'active'
      AND y.campus_id IS NOT DISTINCT FROM _year.campus_id
  ) THEN RAISE EXCEPTION 'Another academic year is already active for this campus'; END IF;
  UPDATE public.education_academic_years SET status = _status WHERE id = _year.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'academic_year.' || _status, 'academic_year', _year.id, jsonb_build_object('previous_status', _year.status));
  RETURN jsonb_build_object('id', _year.id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_create_admission(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID; _campus UUID := (_payload->>'campus_id')::UUID; _year UUID := (_payload->>'academic_year_id')::UUID; _number TEXT; _key UUID := NULLIF(_payload->>'idempotency_key','')::UUID; _existing public.education_admissions;
BEGIN
  PERFORM public.education_require(_company_id, 'education.admissions.manage');
  IF _key IS NULL THEN RAISE EXCEPTION 'idempotency_key is required'; END IF;
  IF lower(trim(COALESCE(_payload->>'guardian_email',''))) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'Enter a valid guardian email'; END IF;
  IF NULLIF(_payload->>'date_of_birth','')::DATE > CURRENT_DATE THEN RAISE EXCEPTION 'Date of birth cannot be in the future'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_company_id::TEXT || ':admission:' || _key::TEXT, 0));
  SELECT * INTO _existing FROM public.education_admissions WHERE company_id = _company_id AND idempotency_key = _key;
  IF FOUND THEN RETURN jsonb_build_object('id', _existing.id, 'application_number', _existing.application_number, 'status', _existing.status, 'replayed', true); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_campuses WHERE id = _campus AND company_id = _company_id AND status = 'active') THEN RAISE EXCEPTION 'Choose an active campus in this organisation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.education_academic_years WHERE id = _year AND company_id = _company_id AND campus_id = _campus AND status IN ('draft','active')) THEN RAISE EXCEPTION 'Choose an open academic year for this campus'; END IF;
  _number := public.education_next_number(_company_id, 'application', 'APP-');
  INSERT INTO public.education_admissions(company_id, campus_id, academic_year_id, application_number, idempotency_key, applicant_first_name, applicant_last_name, date_of_birth, applicant_email, applicant_phone, guardian_name, guardian_email, guardian_phone, created_by)
  VALUES (_company_id, _campus, _year, _number, _key, trim(_payload->>'first_name'), trim(_payload->>'last_name'), NULLIF(_payload->>'date_of_birth','')::DATE,
    NULLIF(lower(trim(_payload->>'applicant_email')),''), NULLIF(trim(_payload->>'applicant_phone'),''), trim(_payload->>'guardian_name'), lower(trim(_payload->>'guardian_email')), NULLIF(trim(_payload->>'guardian_phone'),''), auth.uid()) RETURNING id INTO _id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'admission.submitted', 'admission', _id, jsonb_build_object('application_number', _number));
  RETURN jsonb_build_object('id', _id, 'application_number', _number, 'status', 'submitted');
END;
$$;

CREATE OR REPLACE FUNCTION public.education_decide_admission(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _application public.education_admissions; _status TEXT := _payload->>'status';
BEGIN
  PERFORM public.education_require(_company_id, 'education.admissions.manage');
  SELECT * INTO _application FROM public.education_admissions WHERE id = (_payload->>'admission_id')::UUID AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  IF _application.status NOT IN ('submitted','under_review','waitlisted','offered') OR _status NOT IN ('under_review','waitlisted','offered','rejected','accepted','withdrawn') THEN RAISE EXCEPTION 'Unsupported application decision'; END IF;
  IF _status IN ('accepted','enrolled') AND _application.status NOT IN ('offered','accepted') THEN RAISE EXCEPTION 'An offer is required before acceptance'; END IF;
  UPDATE public.education_admissions SET status = _status, decision_note = NULLIF(trim(_payload->>'note'),''), decided_by = auth.uid(), decided_at = now() WHERE id = _application.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'admission.' || _status, 'admission', _application.id, jsonb_build_object('from', _application.status, 'to', _status));
  RETURN jsonb_build_object('id', _application.id, 'status', _status);
END;
$$;

CREATE OR REPLACE FUNCTION public.education_enrol_admission(_company_id UUID, _payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _application public.education_admissions; _student UUID; _guardian UUID; _enrolment UUID; _number TEXT; _existing_student RECORD; _enrolled_on DATE := COALESCE(NULLIF(_payload->>'enrolled_on','')::DATE, CURRENT_DATE);
BEGIN
  PERFORM public.education_require(_company_id, 'education.admissions.manage');
  PERFORM public.education_require(_company_id, 'education.students.manage');
  SELECT * INTO _application FROM public.education_admissions WHERE id = (_payload->>'admission_id')::UUID AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  SELECT id, student_number INTO _existing_student FROM public.education_students WHERE company_id = _company_id AND source_admission_id = _application.id;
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
  UPDATE public.education_admissions SET status = 'enrolled', decided_by = auth.uid(), decided_at = now() WHERE id = _application.id;
  INSERT INTO public.education_audit_log(company_id, action, entity_type, entity_id, details)
  VALUES (_company_id, 'student.enrolled', 'student', _student, jsonb_build_object('admission_id', _application.id, 'enrolment_id', _enrolment, 'primary_guardian_id', _guardian));
  RETURN jsonb_build_object('id', _student, 'student_number', _number, 'enrolment_id', _enrolment, 'status', 'active');
END;
$$;

ALTER TABLE public.education_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_student_guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_enrolments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY education_settings_select ON public.education_settings FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.settings.manage'));
CREATE POLICY education_campuses_select ON public.education_campuses FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
CREATE POLICY education_academic_years_select ON public.education_academic_years FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.view'));
CREATE POLICY education_admissions_select ON public.education_admissions FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.admissions.view'));
CREATE POLICY education_students_select ON public.education_students FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.students.view'));
CREATE POLICY education_guardians_select ON public.education_guardians FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.students.view'));
CREATE POLICY education_student_guardians_select ON public.education_student_guardians FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.students.view'));
CREATE POLICY education_enrolments_select ON public.education_enrolments FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'education.students.view'));
CREATE POLICY education_audit_select ON public.education_audit_log FOR SELECT TO authenticated USING (public.is_company_member(company_id) AND public.has_company_permission(company_id, 'audit.view'));

REVOKE ALL ON public.education_settings, public.education_campuses, public.education_academic_years, public.education_admissions, public.education_students, public.education_guardians, public.education_student_guardians, public.education_enrolments, public.education_counters, public.education_audit_log FROM anon, authenticated;
GRANT SELECT ON public.education_settings, public.education_campuses, public.education_academic_years, public.education_admissions, public.education_students, public.education_guardians, public.education_student_guardians, public.education_enrolments, public.education_audit_log TO authenticated;
REVOKE ALL ON FUNCTION public.education_require(UUID, TEXT), public.education_next_number(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.education_workspace(UUID), public.education_save_settings(UUID, JSONB), public.education_create_campus(UUID, JSONB), public.education_create_academic_year(UUID, JSONB), public.education_set_academic_year_status(UUID, JSONB), public.education_create_admission(UUID, JSONB), public.education_decide_admission(UUID, JSONB), public.education_enrol_admission(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_workspace(UUID), public.education_save_settings(UUID, JSONB), public.education_create_campus(UUID, JSONB), public.education_create_academic_year(UUID, JSONB), public.education_set_academic_year_status(UUID, JSONB), public.education_create_admission(UUID, JSONB), public.education_decide_admission(UUID, JSONB), public.education_enrol_admission(UUID, JSONB) TO authenticated;

COMMENT ON TABLE public.education_admissions IS 'Admissions queue; guardian contact data is restricted by education.admissions.view and changes require education.admissions.manage.';
COMMENT ON TABLE public.education_students IS 'Education student identity and lifecycle; sensitive health and safeguarding data must use a separately authorised store.';
COMMENT ON TABLE public.education_guardians IS 'Company-scoped guardian contact identities; guardian portal access requires separate identity verification and is not enabled here.';
COMMENT ON TABLE public.education_student_guardians IS 'Company-scoped student-family links. Admission enrolment creates one primary guardian link; relationship and portal authorisation require explicit future workflow.';
