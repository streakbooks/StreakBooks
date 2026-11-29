CREATE INDEX education_assessment_results_student_profile_idx
  ON public.education_assessment_results(company_id, enrolment_id, assessment_id);

CREATE OR REPLACE FUNCTION public.education_student_profile(
  _company_id UUID,
  _student_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _student JSONB;
  _attendance_allowed BOOLEAN := public.has_company_permission(_company_id, 'education.attendance.view');
  _exams_allowed BOOLEAN := public.has_company_permission(_company_id, 'education.exams.view');
  _fees_allowed BOOLEAN := public.has_company_permission(_company_id, 'education.fees.view');
BEGIN
  PERFORM public.education_require(_company_id, 'education.students.view');

  SELECT jsonb_build_object(
    'id', student.id,
    'student_number', student.student_number,
    'first_name', student.first_name,
    'last_name', student.last_name,
    'preferred_name', student.preferred_name,
    'date_of_birth', student.date_of_birth,
    'status', student.status,
    'campus_id', student.campus_id,
    'campus_name', campus.name,
    'admission', CASE WHEN admission.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', admission.id,
      'application_number', admission.application_number,
      'submitted_on', admission.submitted_on,
      'status', admission.status,
      'decided_at', admission.decided_at
    ) END
  )
  INTO _student
  FROM public.education_students AS student
  JOIN public.education_campuses AS campus
    ON campus.company_id = student.company_id AND campus.id = student.campus_id
  LEFT JOIN public.education_admissions AS admission
    ON admission.company_id = student.company_id AND admission.id = student.source_admission_id
  WHERE student.company_id = _company_id AND student.id = _student_id;

  IF _student IS NULL THEN RAISE EXCEPTION 'Student not found'; END IF;

  RETURN jsonb_build_object(
    'student', _student,
    'access', jsonb_build_object(
      'attendance', _attendance_allowed,
      'exams', _exams_allowed,
      'fees', _fees_allowed
    ),
    'guardians', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'guardian_id', guardian.id,
        'full_name', guardian.full_name,
        'email', guardian.email,
        'phone', guardian.phone,
        'relationship', link.relationship,
        'is_primary', link.is_primary
      ) ORDER BY link.is_primary DESC, guardian.full_name)
      FROM public.education_student_guardians AS link
      JOIN public.education_guardians AS guardian
        ON guardian.company_id = link.company_id AND guardian.id = link.guardian_id
      WHERE link.company_id = _company_id AND link.student_id = _student_id
    ), '[]'::JSONB),
    'siblings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sibling.id,
        'student_number', sibling.student_number,
        'first_name', sibling.first_name,
        'last_name', sibling.last_name,
        'relationship', shared.relationship
      ) ORDER BY sibling.last_name, sibling.first_name)
      FROM (
        SELECT DISTINCT ON (other_link.student_id)
          other_link.student_id,
          other_link.relationship
        FROM public.education_student_guardians AS own_link
        JOIN public.education_student_guardians AS other_link
          ON other_link.company_id = own_link.company_id
          AND other_link.guardian_id = own_link.guardian_id
          AND other_link.student_id <> own_link.student_id
        WHERE own_link.company_id = _company_id AND own_link.student_id = _student_id
        ORDER BY other_link.student_id, other_link.is_primary DESC
      ) AS shared
      JOIN public.education_students AS sibling
        ON sibling.company_id = _company_id AND sibling.id = shared.student_id
    ), '[]'::JSONB),
    'enrolments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', enrolment.id,
        'status', enrolment.status,
        'enrolled_on', enrolment.enrolled_on,
        'campus_id', enrolment.campus_id,
        'campus_name', campus.name,
        'academic_year_id', year.id,
        'academic_year', year.name,
        'class_section_id', section.id,
        'class_name', section.name,
        'class_code', section.code
      ) ORDER BY enrolment.enrolled_on DESC, enrolment.created_at DESC)
      FROM public.education_enrolments AS enrolment
      JOIN public.education_campuses AS campus
        ON campus.company_id = enrolment.company_id AND campus.id = enrolment.campus_id
      JOIN public.education_academic_years AS year
        ON year.company_id = enrolment.company_id AND year.id = enrolment.academic_year_id
      LEFT JOIN public.education_class_sections AS section
        ON section.company_id = enrolment.company_id AND section.id = enrolment.class_section_id
      WHERE enrolment.company_id = _company_id AND enrolment.student_id = _student_id
    ), '[]'::JSONB),
    'attendance', CASE WHEN _attendance_allowed THEN COALESCE((
      SELECT jsonb_agg(to_jsonb(item) ORDER BY item.attendance_date DESC)
      FROM (
        SELECT session.attendance_date, record.status, section.name AS class_name,
          section.code AS class_code, year.name AS academic_year
        FROM public.education_attendance_records AS record
        JOIN public.education_attendance_sessions AS session
          ON session.company_id = record.company_id AND session.id = record.session_id
        JOIN public.education_class_sections AS section
          ON section.company_id = record.company_id AND section.id = record.class_section_id
        JOIN public.education_academic_years AS year
          ON year.company_id = section.company_id AND year.id = section.academic_year_id
        WHERE record.company_id = _company_id AND record.student_id = _student_id
        ORDER BY session.attendance_date DESC
        LIMIT 365
      ) AS item
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'results', CASE WHEN _exams_allowed THEN COALESCE((
      SELECT jsonb_agg(to_jsonb(item) ORDER BY item.scheduled_on DESC)
      FROM (
        SELECT assessment.id AS assessment_id, assessment.name AS assessment,
          assessment.category, assessment.scheduled_on, assessment.max_marks,
          assessment.passing_marks, result.result_status, result.marks,
          result.grade_code, result.grade_point, result.is_passing,
          subject.name AS subject, year.name AS academic_year
        FROM public.education_assessment_results AS result
        JOIN public.education_assessments AS assessment
          ON assessment.company_id = result.company_id
          AND assessment.id = result.assessment_id AND assessment.status = 'published'
        JOIN public.education_class_subjects AS class_subject
          ON class_subject.company_id = assessment.company_id AND class_subject.id = assessment.class_subject_id
        JOIN public.education_subjects AS subject
          ON subject.company_id = class_subject.company_id AND subject.id = class_subject.subject_id
        JOIN public.education_academic_years AS year
          ON year.company_id = assessment.company_id AND year.id = assessment.academic_year_id
        JOIN public.education_enrolments AS enrolment
          ON enrolment.company_id = result.company_id AND enrolment.id = result.enrolment_id
        WHERE result.company_id = _company_id AND enrolment.student_id = _student_id
        ORDER BY assessment.scheduled_on DESC
        LIMIT 500
      ) AS item
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'invoices', CASE WHEN _fees_allowed THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', invoice.id,
        'enrolment_id', enrolment.id,
        'academic_year', year.name,
        'invoice_id', sales_invoice.id,
        'invoice_number', sales_invoice.invoice_number,
        'status', sales_invoice.status,
        'currency_code', sales_invoice.currency_code,
        'total_minor', sales_invoice.total_minor::TEXT,
        'amount_paid_minor', sales_invoice.amount_paid_minor::TEXT,
        'amount_credited_minor', sales_invoice.amount_credited_minor::TEXT,
        'balance_minor', CASE WHEN sales_invoice.status IN ('authorised', 'partly_paid') THEN GREATEST(
          sales_invoice.total_minor - sales_invoice.amount_paid_minor - sales_invoice.amount_credited_minor,
          0
        )::TEXT ELSE '0' END,
        'due_date', sales_invoice.due_date
      ) ORDER BY sales_invoice.due_date DESC, sales_invoice.id DESC)
      FROM public.education_fee_invoices AS invoice
      JOIN public.education_enrolments AS enrolment
        ON enrolment.company_id = invoice.company_id AND enrolment.id = invoice.enrolment_id
      JOIN public.education_academic_years AS year
        ON year.company_id = enrolment.company_id AND year.id = enrolment.academic_year_id
      JOIN public.sales_invoices AS sales_invoice
        ON sales_invoice.company_id = invoice.company_id AND sales_invoice.id = invoice.sales_invoice_id
      WHERE invoice.company_id = _company_id AND enrolment.student_id = _student_id
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'lifecycle', public.education_student_lifecycle_workspace(_company_id, _student_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.education_student_profile(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.education_student_profile(UUID, UUID) TO authenticated;
