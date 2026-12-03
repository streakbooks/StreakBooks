-- Destructive rollback for the Education foundation.
-- Run only after confirming the target backup and that no Education data must be retained.
BEGIN;

DROP FUNCTION IF EXISTS public.education_enrol_admission(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_decide_admission(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_create_admission(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_set_academic_year_status(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_create_academic_year(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_create_campus(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_save_settings(UUID, JSONB);
DROP FUNCTION IF EXISTS public.education_workspace(UUID);
DROP FUNCTION IF EXISTS public.education_next_number(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.education_require(UUID, TEXT);

DROP TABLE IF EXISTS public.education_audit_log;
DROP TABLE IF EXISTS public.education_counters;
DROP TABLE IF EXISTS public.education_enrolments;
DROP TABLE IF EXISTS public.education_students;
DROP TABLE IF EXISTS public.education_admissions;
DROP TABLE IF EXISTS public.education_academic_years;
DROP TABLE IF EXISTS public.education_campuses;
DROP TABLE IF EXISTS public.education_settings;

DELETE FROM public.role_permissions
WHERE permission IN (
  'education.view',
  'education.settings.manage',
  'education.academics.manage',
  'education.admissions.view',
  'education.admissions.manage',
  'education.students.view',
  'education.students.manage',
  'education.export',
  'education.sensitive.view'
);

COMMIT;
