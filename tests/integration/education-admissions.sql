-- Education tenant isolation, intake idempotency, family links, enrolment replay and RLS.
INSERT INTO public.test_permissions (company_id, user_id, permission)
SELECT '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', permission
FROM unnest(ARRAY[
  'education.view', 'education.settings.manage', 'education.academics.manage',
  'education.admissions.view', 'education.admissions.manage',
  'education.students.view', 'education.students.manage',
  'education.fees.view', 'education.fees.manage', 'sales.draft',
  'education.attendance.view', 'education.attendance.manage', 'education.exams.view', 'education.exams.manage', 'payroll.view', 'audit.view'
]) AS permission
ON CONFLICT DO NOTHING;
INSERT INTO public.company_members (company_id, user_id, status)
VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', 'active');
INSERT INTO public.test_permissions (company_id, user_id, permission)
VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', 'education.students.view');
INSERT INTO public.test_permissions (company_id, user_id, permission)
VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'education.view'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'education.attendance.view'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'education.exams.view')
ON CONFLICT DO NOTHING;

INSERT INTO public.contacts(id, company_id, name, kind, email)
VALUES ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
  'Mira Rao', 'customer', 'mira@example.test');
INSERT INTO public.tax_rates(id, company_id, rate_bps, effective_from)
VALUES ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1000, '2020-01-01');
INSERT INTO public.tax_codes(id, company_id, code, name, tax_rate_id, applies_to)
VALUES ('60000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
  'EDU10', 'Education sales tax', '60000000-0000-4000-8000-000000000001', 'sales');
INSERT INTO public.test_permissions (company_id, user_id, permission)
VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'education.view'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'education.academics.manage'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'education.fees.manage'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'audit.view');

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001"}', false);

DO $$
DECLARE
  company UUID := '20000000-0000-4000-8000-000000000001';
  campus UUID;
  year_id UUID;
  second_year UUID;
  destination_campus UUID;
  destination_year UUID;
  destination_class UUID;
  term_one UUID;
  term_two UUID;
  draft_term UUID;
  v_class_id UUID;
  v_second_class_id UUID;
  v_draft_class_id UUID;
  v_subject_id UUID;
  v_english_id UUID;
  v_class_math_subject_id UUID;
  v_second_math_subject_id UUID;
  v_second_english_subject_id UUID;
  v_classroom_id UUID;
  v_slot JSONB;
  application JSONB;
  replay JSONB;
  student JSONB;
  sibling JSONB;
  guardian_link JSONB;
  guardian_replay JSONB;
  first_student_id UUID;
  sibling_student_id UUID;
  primary_guardian UUID;
  secondary_guardian UUID;
  lifecycle JSONB;
  lifecycle_replay JSONB;
  transfer_payload JSONB;
  student_profile JSONB;
  workspace JSONB;
  fee_item JSONB;
  fee_plan JSONB;
  fee_installment JSONB;
  fee_installment_two JSONB;
  fee_invoice JSONB;
  fee_invoice_two JSONB;
  fee_replay JSONB;
  scholarship JSONB;
  scholarship_history JSONB;
  sales_fixture JSONB;
  fee_item_id UUID;
  fee_plan_id UUID;
  fee_installment_id UUID;
  fee_installment_two_id UUID;
  billing_contact UUID := '50000000-0000-4000-8000-000000000001';
  fee_tax_rate UUID := '60000000-0000-4000-8000-000000000001';
  fee_tax_code UUID := '60000000-0000-4000-8000-000000000002';
  grade_scale_id UUID;
  assessment JSONB;
  attendance_date DATE := timezone('America/New_York', now())::DATE;
  substitution_date DATE := date_trunc('week', timezone('America/New_York', now())::DATE)::DATE + 7;
BEGIN
  PERFORM public.education_save_settings(company, jsonb_build_object(
    'institution_name', 'North School', 'institution_kind', 'school',
    'country_code', 'US', 'base_currency', 'USD', 'timezone', 'America/New_York'
  ));
  PERFORM public.test_raises(
    $q$SELECT public.education_save_settings('20000000-0000-4000-8000-000000000001', '{"institution_name":"Bad Country","country_code":"USA","base_currency":"USD"}'::jsonb)$q$,
    'valid ISO country', 'invalid country code is rejected by the mutation RPC'
  );

  campus := (public.education_create_campus(company, '{"code":"MAIN","name":"Main Campus"}'::jsonb)->>'id')::UUID;
  year_id := (public.education_create_academic_year(company, jsonb_build_object(
    'campus_id', campus, 'code', '2026', 'name', '2026–2027',
    'starts_on', '2026-08-01', 'ends_on', '2027-07-31'
  ))->>'id')::UUID;
  PERFORM public.education_set_academic_year_status(company, jsonb_build_object('academic_year_id', year_id, 'status', 'active'));
  second_year := (public.education_create_academic_year(company, jsonb_build_object(
    'campus_id', campus, 'code', '2027', 'name', '2027–2028',
    'starts_on', '2027-08-01', 'ends_on', '2028-07-31'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_set_academic_year_status(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', second_year, 'status', 'active')),
    'already active', 'only one academic year can be active for a campus'
  );

  term_one := (public.education_save_academic_term(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_number', 1, 'code', 'T1', 'name', 'Autumn term',
    'starts_on', '2026-08-01', 'ends_on', '2026-10-15'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_save_academic_term(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'term_number', 2, 'code', 'T2X', 'name', 'Overlapping term',
        'starts_on', '2026-10-15', 'ends_on', '2026-12-15')),
    'cannot overlap', 'overlapping academic terms are rejected'
  );
  term_two := (public.education_save_academic_term(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_number', 2, 'code', 'T2', 'name', 'Winter term',
    'starts_on', '2026-10-16', 'ends_on', '2026-12-15'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_save_academic_term(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'term_number', 3, 'code', 'T3X', 'name', 'Outside term',
        'starts_on', '2026-07-31', 'ends_on', '2026-08-20')),
    'stay within', 'term dates cannot start before the academic year'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_save_academic_term(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'term_number', 3, 'code', 'T3X', 'name', 'Outside term',
        'starts_on', '2027-07-20', 'ends_on', '2027-08-01')),
    'stay within', 'term dates cannot end after the academic year'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_set_academic_year_status(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'status', 'closed')),
    'Close all academic terms', 'an academic year cannot close while its terms remain open'
  );
  draft_term := (public.education_save_academic_term(company, jsonb_build_object(
    'academic_year_id', second_year, 'term_number', 1, 'code', 'T1', 'name', 'Spring term',
    'starts_on', '2027-08-01', 'ends_on', '2027-12-15'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_set_academic_term_status(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', second_year, 'term_id', draft_term, 'status', 'active')),
    'only in an active year', 'term activation requires an active academic year'
  );
  PERFORM public.education_set_academic_term_status(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_id', term_one, 'status', 'active'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_set_academic_term_status(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'term_id', term_two, 'status', 'active')),
    'already active', 'only one academic term can be active in an academic year'
  );
  PERFORM public.education_set_academic_term_status(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_id', term_one, 'status', 'closed'
  ));
  PERFORM public.education_set_academic_term_status(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_id', term_two, 'status', 'active'
  ));
  PERFORM public.education_set_academic_term_status(company, jsonb_build_object(
    'academic_year_id', year_id, 'term_id', term_two, 'status', 'closed'
  ));
  v_class_id := (public.education_create_class_section(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', year_id, 'code', 'G1-A', 'name', 'Grade 1 · A',
    'grade_level', 'Grade 1', 'capacity', 1
  ))->>'id')::UUID;
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', v_class_id, 'status', 'active'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_create_class_section(%L, %L::jsonb)', company,
      jsonb_build_object('campus_id', campus, 'academic_year_id', year_id, 'code', 'G1-A',
        'name', 'Duplicate section', 'grade_level', 'Grade 1', 'capacity', 30)),
    'duplicate key', 'class section code must be unique within an academic year'
  );
  v_subject_id := (public.education_create_subject(company, jsonb_build_object(
    'code', 'MATH', 'name', 'Mathematics', 'subject_group', 'Core'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_create_subject(%L, %L::jsonb)', company,
      jsonb_build_object('code', 'MATH', 'name', 'Duplicate Mathematics')),
    'duplicate key', 'subject code must be unique within an organisation'
  );
  v_class_math_subject_id := (public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_class_id, 'subject_id', v_subject_id, 'weekly_periods', 5,
    'teacher_employee_id', '30000000-0000-4000-8000-000000000001'
  ))->>'id')::UUID;
  PERFORM public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_class_id, 'subject_id', v_subject_id, 'weekly_periods', 4
  ));
  PERFORM public.test_assert(
    jsonb_array_length(public.education_academic_catalogue(company)->'class_subjects') = 1
      AND public.education_academic_catalogue(company)->'class_subjects'->0->>'weekly_periods' = '4',
    'reassigning a subject updates its periods without creating a duplicate'
  );
  PERFORM public.test_assert(
    public.education_academic_catalogue(company)->'class_subjects'->0->>'teacher_employee_id' = '30000000-0000-4000-8000-000000000001',
    'updating weekly periods preserves the assigned employee'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_assign_class_subject(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_class_id, 'subject_id', v_subject_id,
        'weekly_periods', 4, 'teacher_employee_id', '30000000-0000-4000-8000-000000000002')),
    'active employee in this organisation', 'an employee from another company cannot be assigned as teacher'
  );
  v_draft_class_id := (public.education_create_class_section(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', second_year, 'code', 'G2-A', 'name', 'Grade 2 · A',
    'grade_level', 'Grade 2', 'capacity', 28
  ))->>'id')::UUID;
  v_second_class_id := (public.education_create_class_section(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', year_id, 'code', 'G1-B', 'name', 'Grade 1 · B',
    'grade_level', 'Grade 1', 'capacity', 30
  ))->>'id')::UUID;
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'status', 'active'
  ));
  v_second_math_subject_id := (public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'subject_id', v_subject_id, 'weekly_periods', 2
  ))->>'id')::UUID;
  v_english_id := (public.education_create_subject(company, jsonb_build_object(
    'code', 'ENG', 'name', 'English'
  ))->>'id')::UUID;
  v_second_english_subject_id := (public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'subject_id', v_english_id, 'weekly_periods', 2,
    'teacher_employee_id', '30000000-0000-4000-8000-000000000001'
  ))->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_set_class_section_status(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_draft_class_id, 'status', 'active')),
    'only in an active academic year', 'classes cannot activate before their academic year is active'
  );

  application := public.education_create_admission(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', year_id,
    'first_name', 'Asha', 'last_name', 'Rao', 'date_of_birth', '2012-04-09',
    'guardian_name', 'Mira Rao', 'guardian_email', 'mira@example.test',
    'guardian_phone', '+1-555-0100', 'idempotency_key', '70000000-0000-4000-8000-000000000001'
  ));
  replay := public.education_create_admission(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', year_id,
    'first_name', 'Asha', 'last_name', 'Rao', 'date_of_birth', '2012-04-09',
    'guardian_name', 'Mira Rao', 'guardian_email', 'mira@example.test',
    'guardian_phone', '+1-555-0100', 'idempotency_key', '70000000-0000-4000-8000-000000000001'
  ));
  PERFORM public.test_assert((replay->>'replayed')::BOOLEAN, 'admission request replay returns the original application');
  PERFORM public.test_assert(
    (SELECT count(*) = 1 FROM public.education_admissions WHERE company_id = company),
    'idempotent admission request creates one application'
  );
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', application->>'id', 'status', 'under_review'));
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', application->>'id', 'status', 'offered'));
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', application->>'id', 'status', 'accepted'));
  student := public.education_enrol_admission(company, jsonb_build_object('admission_id', application->>'id'));
  first_student_id := (student->>'id')::UUID;
  primary_guardian := (SELECT link.guardian_id FROM public.education_student_guardians AS link WHERE link.company_id = company AND link.student_id = first_student_id AND link.is_primary);
  replay := public.education_enrol_admission(company, jsonb_build_object('admission_id', application->>'id'));
  PERFORM public.test_assert((replay->>'replayed')::BOOLEAN, 'enrolment retry returns the existing student');
  PERFORM public.test_assert((replay->>'id')::UUID = first_student_id, 'enrolment retry does not create a second student');
  PERFORM public.test_assert((replay->>'enrolment_id')::UUID = (student->>'enrolment_id')::UUID, 'enrolment retry returns the existing enrolment');
  PERFORM public.test_assert(primary_guardian IS NOT NULL, 'enrolment links the primary guardian');

  sibling := public.education_create_admission(company, jsonb_build_object(
    'campus_id', campus, 'academic_year_id', year_id,
    'first_name', 'Neel', 'last_name', 'Rao',
    'guardian_name', 'Mira Rao', 'guardian_email', 'MIRA@example.test',
    'idempotency_key', '70000000-0000-4000-8000-000000000002'
  ));
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', sibling->>'id', 'status', 'under_review'));
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', sibling->>'id', 'status', 'offered'));
  PERFORM public.education_decide_admission(company, jsonb_build_object('admission_id', sibling->>'id', 'status', 'accepted'));
  sibling := public.education_enrol_admission(company, jsonb_build_object('admission_id', sibling->>'id'));
  sibling_student_id := (sibling->>'id')::UUID;
  PERFORM public.test_assert(
    (SELECT count(*) = 1 FROM public.education_guardians WHERE company_id = company AND email = 'mira@example.test'),
    'siblings share one company-scoped guardian identity'
  );
  PERFORM public.test_assert(
    (SELECT count(*) = 2 FROM public.education_student_guardians WHERE company_id = company AND guardian_id = primary_guardian),
    'one guardian can be linked to multiple students'
  );
  guardian_link := public.education_add_student_guardian(company, jsonb_build_object(
    'student_id', first_student_id, 'full_name', 'Arun Rao', 'email', 'arun@example.test',
    'phone', '+1-555-0101', 'relationship', 'father'
  ));
  secondary_guardian := (guardian_link->>'id')::UUID;
  PERFORM public.test_assert(guardian_link->>'status' = 'linked',
    'student managers can link a secondary guardian');
  PERFORM public.test_assert(
    (SELECT count(*) = 1 FROM public.education_student_guardians
      WHERE company_id = company AND student_id = first_student_id AND guardian_id = secondary_guardian AND NOT is_primary),
    'secondary guardian linkage preserves the existing primary guardian'
  );
  guardian_replay := public.education_add_student_guardian(company, jsonb_build_object(
    'student_id', first_student_id, 'full_name', 'Different Name', 'email', 'ARUN@example.test',
    'relationship', 'other'
  ));
  PERFORM public.test_assert(guardian_replay->>'status' = 'unchanged'
    AND (guardian_replay->>'id')::UUID = secondary_guardian,
    'replaying a guardian link is idempotent and case-insensitive by email');
  PERFORM public.test_assert(
    (SELECT full_name = 'Arun Rao' FROM public.education_guardians
      WHERE company_id = company AND id = secondary_guardian)
    AND (SELECT relationship = 'father' FROM public.education_student_guardians
      WHERE company_id = company AND student_id = first_student_id AND guardian_id = secondary_guardian),
    'replay does not overwrite an existing guardian identity or relationship'
  );
  guardian_link := public.education_add_student_guardian(company, jsonb_build_object(
    'student_id', sibling_student_id, 'full_name', 'Arun Rao', 'email', 'arun@example.test',
    'relationship', 'father'
  ));
  PERFORM public.test_assert((guardian_link->>'id')::UUID = secondary_guardian,
    'a guardian contact can link to a sibling without duplicating the company contact');
  PERFORM public.test_raises(
    format('SELECT public.education_add_student_guardian(%L, %L::jsonb)', company,
      jsonb_build_object('student_id', first_student_id, 'full_name', 'Invalid',
        'email', 'not-an-email', 'relationship', 'father')),
    'valid guardian email', 'guardian management rejects malformed email addresses'
  );
  PERFORM public.test_assert(
    (SELECT count(*) = 2 FROM public.education_enrolments WHERE company_id = company AND student_id IN (first_student_id, sibling_student_id)),
    'each student has one transactionally created enrolment record'
  );
  PERFORM public.test_assert(
    public.education_assign_student_class(company, jsonb_build_object(
      'enrolment_id', student->>'enrolment_id', 'class_section_id', v_class_id
    ))->>'status' = 'assigned',
    'active enrolment can be placed in an active matching class section'
  );
  PERFORM public.test_assert(
    public.education_assign_student_class(company, jsonb_build_object(
      'enrolment_id', student->>'enrolment_id', 'class_section_id', v_class_id
    ))->>'status' = 'unchanged',
    'repeated placement is idempotent and does not consume another seat'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_assign_student_class(%L, %L::jsonb)', company,
      jsonb_build_object('enrolment_id', sibling->>'enrolment_id', 'class_section_id', v_class_id)),
    'at capacity', 'class placement rejects enrolments above section capacity'
  );
  PERFORM public.test_assert(
    (SELECT class_section_id = v_class_id FROM public.education_enrolments
      WHERE company_id = company AND id = (student->>'enrolment_id')::UUID),
    'class placement is stored on the company-scoped enrolment'
  );
  PERFORM public.education_assign_student_class(company, jsonb_build_object(
    'enrolment_id', student->>'enrolment_id', 'class_section_id', NULL
  ));
  PERFORM public.test_assert(
    public.education_assign_student_class(company, jsonb_build_object(
      'enrolment_id', sibling->>'enrolment_id', 'class_section_id', v_class_id
    ))->>'status' = 'assigned',
    'a released class seat can be assigned to another active enrolment'
  );
  PERFORM public.test_assert(
    public.education_save_daily_attendance(company, jsonb_build_object(
      'class_section_id', v_class_id, 'attendance_date', attendance_date,
      'entries', jsonb_build_array(jsonb_build_object('enrolment_id', sibling->>'enrolment_id', 'status', 'present'))
    ))->>'status' = 'submitted',
    'daily attendance can be submitted for the complete active class roster'
  );
  PERFORM public.test_assert(
    public.education_attendance_register(company, v_class_id, attendance_date)->'roster'->0->>'status' = 'present'
      AND public.education_attendance_register(company, v_class_id, attendance_date)->'roster'->0->>'first_name' = 'Neel',
    'attendance register returns the placed student and recorded status'
  );
  PERFORM public.test_assert(
    public.education_save_daily_attendance(company, jsonb_build_object(
      'class_section_id', v_class_id, 'attendance_date', attendance_date,
      'entries', jsonb_build_array(jsonb_build_object('enrolment_id', sibling->>'enrolment_id', 'status', 'present'))
    ))->>'status' = 'unchanged',
    'retrying an unchanged attendance register is idempotent'
  );
  PERFORM public.test_assert(
    public.education_save_daily_attendance(company, jsonb_build_object(
      'class_section_id', v_class_id, 'attendance_date', attendance_date,
      'entries', jsonb_build_array(jsonb_build_object('enrolment_id', sibling->>'enrolment_id', 'status', 'late'))
    ))->>'status' = 'submitted'
      AND public.education_attendance_register(company, v_class_id, attendance_date)->'roster'->0->>'status' = 'late',
    'attendance corrections update the existing register'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_save_daily_attendance(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_class_id, 'attendance_date', attendance_date,
        'entries', '[]'::jsonb)),
    'exactly one attendance status', 'attendance cannot be submitted with an incomplete roster'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_save_daily_attendance(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_class_id, 'attendance_date', attendance_date + 1,
        'entries', jsonb_build_array(jsonb_build_object('enrolment_id', sibling->>'enrolment_id', 'status', 'present')))),
    'future date', 'attendance cannot be recorded in the future'
  );
  PERFORM public.test_assert(
    public.education_attendance_register(company, v_class_id, attendance_date)->'summary'->>'late' = '1',
    'attendance corrections preserve one record and update the register summary'
  );
  grade_scale_id := (public.education_save_grade_scale(company,jsonb_build_object(
    'academic_year_id',year_id,'code','STD','name','Standard scale','bands',jsonb_build_array(
      jsonb_build_object('code','A','label','Excellent','minimum_percent',90,'grade_point',4,'is_passing',true),
      jsonb_build_object('code','B','label','Good','minimum_percent',80,'grade_point',3,'is_passing',true),
      jsonb_build_object('code','C','label','Satisfactory','minimum_percent',70,'grade_point',2,'is_passing',true),
      jsonb_build_object('code','D','label','Needs work','minimum_percent',60,'grade_point',1,'is_passing',false),
      jsonb_build_object('code','F','label','Fail','minimum_percent',0,'grade_point',0,'is_passing',false)
    )))->>'id')::UUID;
  PERFORM public.education_activate_grade_scale(company,grade_scale_id);
  assessment:=public.education_save_assessment(company,jsonb_build_object(
    'academic_year_id',year_id,'class_section_id',v_class_id,'class_subject_id',v_class_math_subject_id,
    'code','MATH-Q1','name','Mathematics assessment','category','exam','scheduled_on',attendance_date,'max_marks',100,'passing_marks',60
  ));
  PERFORM public.education_schedule_assessment(company,(assessment->>'id')::UUID);
  PERFORM public.test_raises(format('SELECT public.education_publish_assessment(%L,%L)',company,assessment->>'id'),
    'Complete the entire enrolled class roster','publishing requires a full class result roster');
  PERFORM public.test_raises(format('SELECT public.education_save_assessment_results(%L,%L,%L::jsonb)',company,assessment->>'id',
    jsonb_build_array(jsonb_build_object('enrolment_id',sibling->>'enrolment_id','result_status','graded','marks',101))),
    'between zero and the maximum','gradebook rejects marks above the assessment maximum');
  PERFORM public.education_save_assessment_results(company,(assessment->>'id')::UUID,jsonb_build_array(
    jsonb_build_object('enrolment_id',sibling->>'enrolment_id','result_status','graded','marks',85)
  ));
  PERFORM public.education_publish_assessment(company,(assessment->>'id')::UUID);
  PERFORM public.test_assert(public.education_student_report_card(company,(sibling->>'enrolment_id')::UUID,year_id)->'results'->0->>'grade_code'='B',
    'published marks snapshot the active grade band on the student report card');
  PERFORM public.test_assert(public.education_student_report_card(company,(sibling->>'enrolment_id')::UUID,year_id)->'summary'->>'average_percent'='85.00',
    'report card summarizes the published assessment average');
  PERFORM public.test_assert(jsonb_array_length(public.education_exams_workspace(company)->'assessments')=1,
    'exams workspace returns tenant-scoped assessments to authorised staff');
  fee_item := public.education_save_fee_item(company, jsonb_build_object(
    'code', 'TUITION', 'name', 'Tuition', 'revenue_account_id', '40000000-0000-4000-8000-000000000022',
    'tax_code_id', fee_tax_code
  ));
  fee_item_id := (fee_item->>'id')::UUID;
  fee_plan := public.education_save_fee_plan(company, jsonb_build_object(
    'academic_year_id', year_id, 'campus_id', campus, 'class_section_id', v_class_id,
    'code', '2026-TUITION', 'name', '2026 Tuition', 'currency_code', 'USD'
  ));
  fee_plan_id := (fee_plan->>'id')::UUID;
  fee_installment := public.education_save_fee_installment(company, jsonb_build_object(
    'fee_plan_id', fee_plan_id, 'installment_number', 1, 'name', 'Term 1',
    'due_date', attendance_date, 'lines', jsonb_build_array(jsonb_build_object(
      'fee_item_id', fee_item_id, 'amount_minor', 10000
    ))
  ));
  fee_installment_id := (fee_installment->>'id')::UUID;
  fee_installment_two := public.education_save_fee_installment(company, jsonb_build_object(
    'fee_plan_id', fee_plan_id, 'installment_number', 2, 'name', 'Term 2',
    'due_date', attendance_date + 90, 'lines', jsonb_build_array(jsonb_build_object(
      'fee_item_id', fee_item_id, 'amount_minor', 10000
    ))
  ));
  fee_installment_two_id := (fee_installment_two->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_save_fee_plan(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'campus_id', campus,
        'code', 'BYPASS', 'name', 'Bypass activation', 'status', 'active')),
    'drafts', 'fee plan save cannot bypass activation checks'
  );
  PERFORM public.education_activate_fee_plan(company, fee_plan_id);
  PERFORM public.education_save_student_billing_contact(company,
    jsonb_build_object('student_id', sibling_student_id, 'billing_contact_id', billing_contact));
  scholarship := public.education_request_scholarship_award(company, jsonb_build_object(
    'student_id', sibling_student_id, 'academic_year_id', year_id,
    'name', 'Need-based tuition concession', 'discount_bps', 5000,
    'annual_cap_minor', 4500, 'reason', 'Approved financial assistance decision'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_set_scholarship_status(%L,%L,%L)', company, scholarship->>'id', 'approved'),
    'different authorised reviewer', 'scholarship requester cannot approve their own award'
  );
  PERFORM set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003"}', false);
  PERFORM public.education_set_scholarship_status(company, (scholarship->>'id')::UUID, 'approved');
  PERFORM set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001"}', false);
  fee_invoice := public.education_generate_fee_invoice(
    company, (sibling->>'enrolment_id')::UUID, fee_installment_id
  );
  PERFORM public.test_assert(fee_invoice->>'status' = 'draft' AND fee_invoice->>'number' LIKE 'INV-FIXTURE-%',
    'fee billing creates a draft in the canonical Sales invoice workflow');
  sales_fixture := public.test_education_sales_invoice(company, (fee_invoice->>'id')::UUID);
  PERFORM public.test_assert(
    (sales_fixture->'invoice'->>'subtotal_minor')::BIGINT = 5500
      AND (sales_fixture->'invoice'->>'tax_minor')::BIGINT = 550
      AND (sales_fixture->'invoice'->>'total_minor')::BIGINT = 6050
      AND (sales_fixture->'lines'->0->>'discount_minor')::BIGINT = 4500
      AND (sales_fixture->'lines'->0->>'net_minor')::BIGINT = 5500
      AND (sales_fixture->'lines'->0->>'tax_rate_bps')::INTEGER = 1000
      AND (sales_fixture->'lines'->0->>'tax_minor')::BIGINT = 550
      AND sales_fixture->'lines'->0->>'account_id' = '40000000-0000-4000-8000-000000000022',
    'approved capped scholarship is applied to the Sales draft and recalculates taxable amounts'
  );
  PERFORM public.test_assert(
    (public.education_scholarship_workspace(company)->'awards'->0->>'used_minor')::BIGINT = 4500,
    'scholarship workspace reports the annual cap consumed by its applied invoice discount'
  );
  fee_invoice_two := public.education_generate_fee_invoice(
    company, (sibling->>'enrolment_id')::UUID, fee_installment_two_id
  );
  sales_fixture := public.test_education_sales_invoice(company, (fee_invoice_two->>'id')::UUID);
  PERFORM public.test_assert(
    (sales_fixture->'invoice'->>'total_minor')::BIGINT = 11000
      AND (sales_fixture->'lines'->0->>'discount_minor')::BIGINT = 0,
    'the same award does not exceed its annual cap on a later installment'
  );
  scholarship_history := public.education_student_scholarship_history(company, sibling_student_id);
  PERFORM public.test_assert(
    jsonb_array_length(scholarship_history->'awards') = 1
      AND (scholarship_history->'awards'->0->>'used_minor')::BIGINT = 4500
      AND jsonb_array_length(scholarship_history->'awards'->0->'applications') = 1,
    'Student 360 exposes scoped award and applied-invoice history'
  );
  PERFORM set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002"}', false);
  PERFORM public.test_raises(
    format('SELECT public.education_student_scholarship_history(%L,%L)', company, sibling_student_id),
    'Missing permission education.students.view', 'users without student access cannot read scholarship history'
  );
  PERFORM set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001"}', false);
  PERFORM public.test_raises(
    'SELECT public.education_scholarship_workspace(''20000000-0000-4000-8000-000000000002'')',
    'do not have access', 'another organisation cannot read scholarship records'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_student_scholarship_history(%L,%L)',
      '20000000-0000-4000-8000-000000000002', sibling_student_id),
    'do not have access', 'another organisation cannot read scholarship history through Student 360'
  );
  PERFORM public.test_raises(
    'SELECT * FROM public.education_scholarship_awards',
    'permission denied', 'scholarship rows cannot be read outside the scoped RPC'
  );
  fee_replay := public.education_generate_fee_invoice(
    company, (sibling->>'enrolment_id')::UUID, fee_installment_id
  );
  PERFORM public.test_assert(fee_replay->>'id' = fee_invoice->>'id' AND (fee_replay->>'replayed')::BOOLEAN,
    'retrying fee invoicing returns the original Sales invoice without duplication');
  PERFORM public.test_assert(
    jsonb_array_length(public.education_fee_workspace(company)->'billing_students') = 2
      AND public.education_fee_workspace(company)->'plans'->0->'installments'->0->'invoices'->0->>'sales_invoice_id' = fee_invoice->>'id',
    'fee workspace exposes tenant-scoped students, installments and canonical invoice status'
  );
  v_classroom_id := (public.education_create_classroom(company, jsonb_build_object(
    'campus_id', campus, 'code', 'R101', 'name', 'Room 101', 'capacity', 1
  ))->>'id')::UUID;
  v_slot := public.education_create_timetable_slot(company, jsonb_build_object(
    'class_subject_id', v_class_math_subject_id, 'day_of_week', 1,
    'starts_at', '08:00', 'ends_at', '08:45', 'classroom_id', v_classroom_id
  ));
  PERFORM public.test_assert(v_slot->>'status' = 'scheduled',
    'a period can be scheduled with a valid room and active class subject');
  PERFORM public.test_raises(
    format('SELECT public.education_save_teacher_substitution(%L, %L::jsonb)', company,
      jsonb_build_object('timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date,
        'substitute_employee_id', '30000000-0000-4000-8000-000000000003', 'reason', 'Approved leave')),
    'approved leave', 'an employee with approved HR leave cannot substitute a lesson'
  );
  replay := public.education_save_teacher_substitution(company, jsonb_build_object(
    'timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date,
    'substitute_employee_id', '30000000-0000-4000-8000-000000000004', 'reason', 'Teacher absence'
  ));
  PERFORM public.test_assert(replay->>'status' = 'scheduled',
    'a future lesson can be assigned to an active payroll substitute');
  PERFORM public.test_assert(
    public.education_save_teacher_substitution(company, jsonb_build_object(
      'timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date,
      'substitute_employee_id', '30000000-0000-4000-8000-000000000004', 'reason', 'Teacher absence'
    ))->>'status' = 'unchanged',
    'retrying an unchanged substitution is idempotent'
  );
  PERFORM public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'subject_id', v_english_id,
    'weekly_periods', 1, 'teacher_employee_id', '30000000-0000-4000-8000-000000000004'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_create_timetable_slot(%L, %L::jsonb)', company,
      jsonb_build_object('class_subject_id', v_second_english_subject_id, 'day_of_week', 1,
        'starts_at', '08:15', 'ends_at', '08:45')),
    'scheduled teacher substitution', 'recurring schedule edits cannot collide with a booked substitute'
  );
  PERFORM public.education_assign_class_subject(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'subject_id', v_english_id,
    'weekly_periods', 1, 'teacher_employee_id', '30000000-0000-4000-8000-000000000001'
  ));
  PERFORM public.test_assert(
    jsonb_array_length(public.education_teacher_substitution_workspace(company)->'items') = 1,
    'substitution workspace lists date-specific assignments to payroll viewers'
  );
  PERFORM public.test_assert(
    public.education_save_teacher_substitution(company, jsonb_build_object(
      'timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date, 'status', 'cancelled'
    ))->>'status' = 'cancelled',
    'a scheduled teacher substitution can be cancelled with an audit-safe status change'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_create_timetable_slot(%L, %L::jsonb)', company,
      jsonb_build_object('class_subject_id', v_class_math_subject_id, 'day_of_week', 1,
        'starts_at', '08:30', 'ends_at', '09:15')),
    'class already has a lesson', 'a cohort cannot have overlapping lessons');
  PERFORM public.test_raises(
    format('SELECT public.education_create_timetable_slot(%L, %L::jsonb)', company,
      jsonb_build_object('class_subject_id', v_second_math_subject_id, 'day_of_week', 1,
        'starts_at', '08:15', 'ends_at', '09:00', 'classroom_id', v_classroom_id)),
    'classroom is already booked', 'a classroom cannot be double-booked');
  PERFORM public.test_assert(
    public.education_create_timetable_slot(company, jsonb_build_object(
      'class_subject_id', v_second_math_subject_id, 'day_of_week', 1,
      'starts_at', '08:30', 'ends_at', '09:00'
    ))->>'status' = 'scheduled',
    'different cohorts can use the same time when teacher and room resources are available'
  );
  PERFORM public.education_save_teacher_substitution(company, jsonb_build_object(
    'timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date,
    'substitute_employee_id', '30000000-0000-4000-8000-000000000004', 'reason', 'Teacher absence'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_assign_class_subject(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_second_class_id, 'subject_id', v_subject_id,
        'weekly_periods', 2, 'teacher_employee_id', '30000000-0000-4000-8000-000000000004')),
    'conflicts with a scheduled substitution', 'teacher reassignment cannot collide with a booked substitute'
  );
  PERFORM public.education_save_teacher_substitution(company, jsonb_build_object(
    'timetable_slot_id', v_slot->>'id', 'substitute_date', substitution_date, 'status', 'cancelled'
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_create_timetable_slot(%L, %L::jsonb)', company,
      jsonb_build_object('class_subject_id', v_second_english_subject_id, 'day_of_week', 1,
        'starts_at', '08:00', 'ends_at', '08:30')),
    'assigned teacher has another lesson', 'a teacher cannot have overlapping lessons across classes');
  PERFORM public.test_raises(
    format('SELECT public.education_assign_class_subject(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_second_class_id, 'subject_id', v_subject_id,
        'weekly_periods', 2, 'teacher_employee_id', '30000000-0000-4000-8000-000000000001')),
    'assigned teacher already has an overlapping', 'teacher reassignment cannot invalidate an existing timetable');
  PERFORM public.education_create_timetable_slot(company, jsonb_build_object(
    'class_subject_id', v_second_math_subject_id, 'day_of_week', 2,
    'starts_at', '08:00', 'ends_at', '08:45', 'classroom_id', v_classroom_id
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_assign_class_subject(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', v_second_class_id, 'subject_id', v_subject_id,
        'weekly_periods', 1)),
    'remove excess timetable periods', 'weekly subject load cannot be reduced below scheduled periods');
  PERFORM public.education_assign_student_class(company, jsonb_build_object(
    'enrolment_id', sibling->>'enrolment_id', 'class_section_id', v_second_class_id
  ));
  PERFORM public.education_assign_student_class(company, jsonb_build_object(
    'enrolment_id', student->>'enrolment_id', 'class_section_id', NULL
  ));
  PERFORM public.test_raises(
    format('SELECT public.education_assign_student_class(%L, %L::jsonb)', company,
      jsonb_build_object('enrolment_id', student->>'enrolment_id', 'class_section_id', v_second_class_id)),
    'scheduled classroom is at capacity', 'future placement cannot exceed the capacity of an assigned room');
  PERFORM public.test_assert(
    jsonb_array_length(public.education_timetable(company)->'slots') = 3
      AND public.education_timetable(company)->'slots'->0->>'teacher_name' = 'Tara Shah',
    'timetable read returns teacher identity only to payroll viewers');

  workspace := public.education_workspace(company);
  PERFORM public.test_assert(
    (SELECT count(*) = 2 FROM jsonb_array_elements(workspace->'audit') AS audit
      WHERE audit->>'action' IN ('attendance.recorded', 'attendance.corrected')),
    'attendance submission and correction create aggregate audit events'
  );
  PERFORM public.test_assert(jsonb_array_length(workspace->'academic_terms') = 3,
    'workspace returns terms across company academic years');
  destination_campus := (public.education_create_campus(company, '{"code":"EAST","name":"East Campus"}'::jsonb)->>'id')::UUID;
  destination_year := (public.education_create_academic_year(company, jsonb_build_object(
    'campus_id', destination_campus, 'code', '2026', 'name', 'East 2026–2027',
    'starts_on', '2026-08-01', 'ends_on', '2027-07-31'
  ))->>'id')::UUID;
  PERFORM public.education_set_academic_year_status(company, jsonb_build_object(
    'academic_year_id', destination_year, 'status', 'active'
  ));
  destination_class := (public.education_create_class_section(company, jsonb_build_object(
    'campus_id', destination_campus, 'academic_year_id', destination_year,
    'code', 'E1-A', 'name', 'East Grade 1', 'grade_level', 'Grade 1', 'capacity', 1
  ))->>'id')::UUID;
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', destination_class, 'status', 'active'
  ));
  transfer_payload := jsonb_build_object(
    'event_type', 'transfer', 'source_enrolment_id', student->>'enrolment_id',
    'destination_academic_year_id', destination_year, 'destination_class_section_id', destination_class,
    'effective_on', timezone('America/New_York', now())::DATE, 'reason', 'Family moved',
    'request_id', '71000000-0000-4000-8000-000000000001'
  );
  lifecycle := public.education_change_student_lifecycle(company, transfer_payload);
  lifecycle_replay := public.education_change_student_lifecycle(company, transfer_payload);
  PERFORM public.test_assert(lifecycle->>'status' = 'transfer'
    AND lifecycle_replay->>'status' = 'replayed'
    AND lifecycle->>'enrolment_id' = lifecycle_replay->>'enrolment_id',
    'transfer retries return the original destination enrolment');
  PERFORM public.test_assert(
    (SELECT status = 'transferred' FROM public.education_enrolments WHERE id = (student->>'enrolment_id')::UUID)
    AND (SELECT status = 'active' AND class_section_id = destination_class FROM public.education_enrolments WHERE id = (lifecycle->>'enrolment_id')::UUID)
    AND (SELECT campus_id = destination_campus FROM public.education_students WHERE id = first_student_id),
    'transfer atomically closes the source, updates campus and places the destination enrolment');
  PERFORM public.test_raises(
    format('SELECT public.education_change_student_lifecycle(%L, %L::jsonb)', company,
      transfer_payload || jsonb_build_object('reason', 'Changed details')),
    'already used for different student details', 'a lifecycle retry key cannot be reused for changed details');
  PERFORM public.test_raises(
    format('SELECT public.education_change_student_lifecycle(%L, %L::jsonb)', company,
      jsonb_build_object(
        'event_type', 'transfer', 'source_enrolment_id', sibling->>'enrolment_id',
        'destination_academic_year_id', destination_year, 'destination_class_section_id', destination_class,
        'effective_on', timezone('America/New_York', now())::DATE, 'reason', 'Capacity check',
        'request_id', '71000000-0000-4000-8000-000000000002')),
    'Class section is at capacity', 'a full destination class rejects the transfer atomically');
  PERFORM public.test_assert(
    (SELECT status = 'active' AND campus_id = campus FROM public.education_enrolments WHERE id = (sibling->>'enrolment_id')::UUID)
      AND (SELECT campus_id = campus FROM public.education_students WHERE id = sibling_student_id),
    'a rejected transfer leaves the source enrolment and student unchanged');
  lifecycle := public.education_change_student_lifecycle(company, jsonb_build_object(
    'event_type', 'withdrawal', 'source_enrolment_id', sibling->>'enrolment_id',
    'effective_on', timezone('America/New_York', now())::DATE, 'reason', 'Family request',
    'request_id', '71000000-0000-4000-8000-000000000003'
  ));
  PERFORM public.test_assert(lifecycle->>'status' = 'withdrawal'
    AND (SELECT status = 'withdrawn' FROM public.education_enrolments WHERE id = (sibling->>'enrolment_id')::UUID)
    AND (SELECT status = 'withdrawn' FROM public.education_students WHERE id = sibling_student_id),
    'withdrawal records the student and enrolment as withdrawn');
  PERFORM public.test_assert(
    (SELECT count(*) = 0 FROM public.education_enrolments WHERE company_id = company AND class_section_id = v_second_class_id AND status = 'active'),
    'withdrawal releases the source class capacity');
  PERFORM public.test_assert(jsonb_array_length(public.education_student_lifecycle_workspace(company, first_student_id)) = 1,
    'student managers can read their transfer history through the scoped function');
  PERFORM public.test_assert((SELECT count(*) = 2 FROM public.education_audit_log
    WHERE company_id = company AND action IN ('student.transferred', 'student.withdrawn')),
    'transfer and withdrawal produce audit records');
  student_profile := public.education_student_profile(company, first_student_id);
  PERFORM public.test_assert(
    student_profile->'student'->>'student_number' = (SELECT student_number FROM public.education_students WHERE id = first_student_id)
      AND student_profile->'student'->'admission'->>'application_number' IS NOT NULL
      AND jsonb_array_length(student_profile->'guardians') = 2
      AND jsonb_array_length(student_profile->'siblings') = 1
      AND jsonb_array_length(student_profile->'enrolments') = 2,
    'student profile returns scoped identity, admission, family and enrolment history');
  student_profile := public.education_student_profile(company, sibling_student_id);
  PERFORM public.test_assert(
    (student_profile->'access'->>'attendance')::BOOLEAN
      AND (student_profile->'access'->>'exams')::BOOLEAN
      AND (student_profile->'access'->>'fees')::BOOLEAN
      AND jsonb_array_length(student_profile->'results') > 0
      AND jsonb_array_length(student_profile->'invoices') > 0
      AND student_profile->'invoices'->0->>'balance_minor' = '0'
      AND jsonb_array_length(student_profile->'lifecycle') = 1,
    'authorised student profile includes attendance, published results, invoices and lifecycle history');
  PERFORM public.test_assert(jsonb_array_length(workspace->'guardians') = 4, 'student-view permission can read all linked guardian contacts');
  PERFORM public.test_assert((SELECT count(*) = 2 FROM public.education_audit_log
    WHERE company_id = company AND action = 'guardian.linked' AND details->>'relationship' = 'father'
      AND NOT (details ? 'email') AND NOT (details ? 'full_name') AND NOT (details ? 'phone')),
    'secondary guardian links create audit events without storing contact details');
  PERFORM public.test_assert(jsonb_array_length(public.education_academic_catalogue(company)->'class_sections') = 4,
    'academic catalogue returns tenant-scoped class sections');
  PERFORM public.test_assert(jsonb_array_length(public.education_academic_catalogue(company)->'subjects') = 2,
    'academic catalogue returns tenant-scoped subjects');
  PERFORM public.test_assert(jsonb_array_length(public.education_academic_catalogue(company)->'class_subjects') = 3,
    'academic catalogue returns class-subject assignments');
  PERFORM public.test_assert(jsonb_array_length(public.education_academic_catalogue(company)->'teachers') = 3,
    'payroll viewers can read the active teacher options');
  PERFORM public.test_assert(public.education_academic_catalogue(company)->'class_subjects'->0->>'teacher_name' = 'Tara Shah',
    'payroll viewers can read assigned teacher names');
  PERFORM public.test_assert((workspace->'metrics'->>'students')::INTEGER = 2, 'student metrics reflect enrolled students');
  PERFORM public.test_raises(
    format('SELECT public.education_set_academic_year_status(%L, %L::jsonb)', company,
      jsonb_build_object('academic_year_id', year_id, 'status', 'closed')),
    'class sections', 'an academic year cannot close while class sections remain open'
  );
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', v_class_id, 'status', 'closed'
  ));
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', v_second_class_id, 'status', 'closed'
  ));
  PERFORM public.education_set_class_section_status(company, jsonb_build_object(
    'class_section_id', v_draft_class_id, 'status', 'closed'
  ));
  PERFORM public.education_set_academic_year_status(company, jsonb_build_object(
    'academic_year_id', year_id, 'status', 'closed'
  ));
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002"}', false);
SELECT public.test_raises(
  $$SELECT public.education_create_classroom('20000000-0000-4000-8000-000000000001',
    '{"campus_id":"00000000-0000-4000-8000-000000000001","code":"DENIED","name":"Denied","capacity":10}'::jsonb)$$,
  'Missing permission', 'view-only roles cannot create classrooms'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_timetable_slots$$,
  'permission denied', 'timetable rows cannot be read directly'
);
SELECT public.test_assert(
  jsonb_typeof(public.education_attendance_register(
    '20000000-0000-4000-8000-000000000001',
    (SELECT id FROM public.education_class_sections WHERE company_id = '20000000-0000-4000-8000-000000000001' AND code = 'G1-A'),
    timezone('America/New_York', now())::DATE
  )->'roster') = 'array',
  'attendance viewers can read a class register through the permission-checked function'
);
SELECT public.test_raises(
  $$SELECT public.education_save_daily_attendance(
    '20000000-0000-4000-8000-000000000001', '{"class_section_id":"00000000-0000-4000-8000-000000000001","attendance_date":"2026-11-29","entries":[]}'::jsonb)$$,
  'Missing permission education.attendance.manage', 'attendance viewers cannot submit or correct registers'
);
SELECT public.test_raises(
  $$SELECT public.education_save_fee_item(
    '20000000-0000-4000-8000-000000000001',
    '{"code":"DENIED","name":"Denied","revenue_account_id":"40000000-0000-4000-8000-000000000022"}'::jsonb
  )$$,
  'Missing permission education.fees.manage', 'attendance viewers cannot create fee items'
);
SELECT public.test_raises(
  $$SELECT public.education_teacher_substitution_workspace('20000000-0000-4000-8000-000000000001')$$,
  'Missing permission payroll.view', 'education users without payroll rights cannot view teacher substitutions'
);
SELECT public.test_raises(
  $$SELECT public.education_save_assessment('20000000-0000-4000-8000-000000000001', '{}'::jsonb)$$,
  'Missing permission education.exams.manage', 'exam viewers cannot create or edit assessments'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_fee_installments$$,
  'permission denied', 'fee schedule rows cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_fee_invoices$$,
  'permission denied', 'fee invoice links cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_scholarship_awards$$,
  'permission denied', 'scholarship awards cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_scholarship_applications$$,
  'permission denied', 'scholarship application history cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_teacher_substitutions$$,
  'permission denied', 'teacher substitution records cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_attendance_sessions$$,
  'permission denied', 'attendance session rows cannot be read directly'
);
SELECT public.test_raises(
  $$SELECT * FROM public.education_attendance_records$$,
  'permission denied', 'attendance record rows cannot be read directly'
);
SELECT public.test_raises($$SELECT * FROM public.education_assessment_results$$,
  'permission denied', 'assessment marks cannot be read directly');
SELECT public.test_raises($$SELECT * FROM public.education_assessments$$,
  'permission denied', 'assessment rows cannot be read directly');
SELECT public.test_raises($$SELECT * FROM public.education_student_lifecycle_events$$,
  'permission denied', 'student lifecycle history cannot be read directly');
SELECT public.test_raises(
  $$SELECT public.education_assign_student_class(
    '20000000-0000-4000-8000-000000000001',
    '{"enrolment_id":"00000000-0000-4000-8000-000000000001","class_section_id":"00000000-0000-4000-8000-000000000001"}'::jsonb
  )$$,
  'Missing permission education.students.manage',
  'view-only roles cannot assign students to classes'
);
SELECT public.test_assert(jsonb_array_length(public.education_academic_catalogue('20000000-0000-4000-8000-000000000001')->'teachers') = 0,
  'education viewers without payroll.view receive no employee options');
SELECT public.test_assert(
  public.education_timetable('20000000-0000-4000-8000-000000000001')->'slots'->0->>'teacher_name' IS NULL,
  'timetable hides teacher identity without payroll.view'
);
SELECT public.test_assert(
  public.education_academic_catalogue('20000000-0000-4000-8000-000000000001')->'class_subjects'->0 ? 'teacher_employee_id'
  AND public.education_academic_catalogue('20000000-0000-4000-8000-000000000001')->'class_subjects'->0->>'teacher_employee_id' IS NULL
  AND public.education_academic_catalogue('20000000-0000-4000-8000-000000000001')->'class_subjects'->0->>'teacher_name' IS NULL,
  'class-subject data hides teacher identity without payroll.view'
);
SELECT public.test_raises(
  $$SELECT teacher_employee_id FROM public.education_class_subjects$$,
  'permission denied', 'class-subject employee identifiers cannot be read directly from the table'
);
SELECT public.test_assert(jsonb_array_length(public.education_workspace('20000000-0000-4000-8000-000000000001')->'admissions') = 0,
  'workspace omits admission details without admissions.view');
SELECT public.test_assert(jsonb_array_length(public.education_workspace('20000000-0000-4000-8000-000000000001')->'guardians') = 0,
  'workspace omits guardian details without students.view');
SELECT public.test_raises(
  $$SELECT public.education_create_subject('20000000-0000-4000-8000-000000000001', '{"code":"SCI","name":"Science"}'::jsonb)$$,
  'Missing permission', 'view-only academic users cannot create subjects'
);
SELECT public.test_assert(public.education_workspace('20000000-0000-4000-8000-000000000001')->'metrics'->>'students' IS NULL,
  'workspace hides student metrics without students.view');
SELECT public.test_assert((SELECT count(*) = 0 FROM public.education_guardians),
  'guardian table RLS hides contacts from a role without students.view');
SELECT public.test_raises(
  $$SELECT public.education_exams_workspace('20000000-0000-4000-8000-000000000001')$$,
  'Missing permission education.students.view', 'exam viewers cannot see student identities without student access');
SELECT public.test_raises(
  $$SELECT public.education_workspace('20000000-0000-4000-8000-000000000002')$$,
  'do not have access', 'another organisation cannot open this workspace'
);
SELECT public.test_raises(
  $$SELECT public.education_add_student_guardian(
    '20000000-0000-4000-8000-000000000002',
    '{"student_id":"00000000-0000-4000-8000-000000000001","full_name":"Blocked","email":"blocked@example.test","relationship":"guardian"}'::jsonb
  )$$,
  'do not have access', 'another organisation cannot receive a guardian relationship mutation'
);
SELECT public.test_raises(
  $$SELECT public.education_student_lifecycle_workspace(
    '20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001')$$,
  'do not have access', 'another organisation cannot read student lifecycle history'
);
SELECT public.test_raises(
  $$SELECT public.education_student_profile(
    '20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001')$$,
  'do not have access', 'another organisation cannot read a student profile'
);
SELECT public.test_raises(
  $$SELECT public.education_change_student_lifecycle(
    '20000000-0000-4000-8000-000000000002',
    '{"event_type":"withdrawal","source_enrolment_id":"00000000-0000-4000-8000-000000000001","effective_on":"2026-11-29","reason":"Blocked","request_id":"71000000-0000-4000-8000-000000000004"}'::jsonb)$$,
  'do not have access', 'another organisation cannot mutate a student lifecycle'
);
SELECT public.test_raises(
  $$INSERT INTO public.education_guardians (company_id, full_name, email) VALUES ('20000000-0000-4000-8000-000000000001', 'Direct Write', 'direct@example.test')$$,
  'permission denied', 'authenticated users cannot bypass the guardian mutation workflow'
);
SELECT public.test_raises(
  $$INSERT INTO public.education_student_guardians (company_id, student_id, guardian_id, relationship) VALUES ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'guardian')$$,
  'permission denied', 'authenticated users cannot bypass the guardian relationship workflow'
);
SELECT public.test_raises(
  $$INSERT INTO public.education_subjects (company_id, code, name) VALUES ('20000000-0000-4000-8000-000000000001', 'BIO', 'Biology')$$,
  'permission denied', 'authenticated users cannot bypass the subject mutation workflow'
);
SELECT public.test_raises(
  $$INSERT INTO public.education_class_sections (company_id) VALUES ('20000000-0000-4000-8000-000000000001')$$,
  'permission denied', 'authenticated users cannot bypass the class mutation workflow'
);
SELECT public.test_raises(
  $$INSERT INTO public.education_class_subjects (company_id) VALUES ('20000000-0000-4000-8000-000000000001')$$,
  'permission denied', 'authenticated users cannot bypass the class-subject assignment workflow'
);
SELECT public.test_raises(
  $$UPDATE public.education_enrolments SET class_section_id = NULL WHERE company_id = '20000000-0000-4000-8000-000000000001'$$,
  'permission denied', 'authenticated users cannot bypass the class placement workflow'
);

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003"}', false);
DO $$
DECLARE company UUID := '20000000-0000-4000-8000-000000000001'; class_id UUID; subject_id UUID; class_subject_id UUID;
BEGIN
  SELECT id INTO class_id FROM public.education_class_sections WHERE company_id = company AND code = 'G1-A';
  SELECT id INTO subject_id FROM public.education_subjects WHERE company_id = company AND code = 'MATH';
  class_subject_id := (public.education_academic_catalogue(company)->'class_subjects'->0->>'id')::UUID;
  PERFORM public.test_raises(
    format('SELECT public.education_assign_class_subject(%L, %L::jsonb)', company,
      jsonb_build_object('class_section_id', class_id, 'subject_id', subject_id, 'weekly_periods', 4,
        'teacher_employee_id', '30000000-0000-4000-8000-000000000001')),
    'Missing permission payroll.view', 'academic managers need payroll.view to assign a teacher'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_assign_student_class(%L, %L::jsonb)', company,
      jsonb_build_object('enrolment_id', '00000000-0000-4000-8000-000000000001',
        'class_section_id', class_id)),
    'Missing permission education.students.manage',
    'academic managers without student management cannot change student placement'
  );
  PERFORM public.test_raises(
    format('SELECT public.education_create_timetable_slot(%L, %L::jsonb)', company,
      jsonb_build_object('class_subject_id', class_subject_id,
        'day_of_week', 1, 'starts_at', '08:00', 'ends_at', '08:45')),
    'Missing permission payroll.view', 'classes with linked teachers require payroll permission for scheduling'
  );
END $$;
SELECT public.test_assert(
  position('30000000-0000-4000-8000-000000000001' IN public.education_workspace('20000000-0000-4000-8000-000000000001')->>'audit') = 0,
  'audit viewers without payroll.view cannot infer assigned employee identities'
);

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000005"}', false);
DO $$
DECLARE
  company UUID := '20000000-0000-4000-8000-000000000001';
  student_id UUID;
  profile JSONB;
BEGIN
  SELECT id INTO student_id FROM public.education_students WHERE company_id = company ORDER BY student_number LIMIT 1;
  profile := public.education_student_profile(company, student_id);
  PERFORM public.test_assert(
    NOT (profile->'access'->>'attendance')::BOOLEAN
      AND NOT (profile->'access'->>'exams')::BOOLEAN
      AND NOT (profile->'access'->>'fees')::BOOLEAN
      AND jsonb_array_length(profile->'attendance') = 0
      AND jsonb_array_length(profile->'results') = 0
      AND jsonb_array_length(profile->'invoices') = 0,
    'student-view-only profile omits attendance, grades and fee details');
END $$;
SELECT public.test_raises(
  $$SELECT public.education_change_student_lifecycle(
    '20000000-0000-4000-8000-000000000001',
    '{"event_type":"withdrawal","source_enrolment_id":"00000000-0000-4000-8000-000000000001","effective_on":"2026-11-29","reason":"Blocked","request_id":"71000000-0000-4000-8000-000000000005"}'::jsonb)$$,
  'Missing permission education.students.manage',
  'student viewers cannot transfer or withdraw without student management permission'
);
SELECT public.test_raises(
  $$SELECT public.education_add_student_guardian(
    '20000000-0000-4000-8000-000000000001',
    '{"student_id":"00000000-0000-4000-8000-000000000001","full_name":"Blocked","email":"blocked@example.test","relationship":"guardian"}'::jsonb
  )$$,
  'Missing permission education.students.manage',
  'student viewers cannot add guardian links without student management permission'
);

SELECT 'PASS: Education admissions, calendar, staff-linked teaching, capacity-enforced student placement, enrolment and tenant isolation' AS result;
