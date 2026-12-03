# School & Education Management — Foundation batch

This batch implements organisation-level institution settings, campuses, academic years, an admissions queue, admission decisions, and atomic student enrolment from an accepted application.

It does not implement fees, ledger posting, academic terms/classes, attendance, timetable, gradebook, staff, portals, payment gateways, imports, or regional compliance. The admissions and student records contain personal data and are permission-gated in the server functions and RLS policies. Health and safeguarding data are not stored in this foundation.

Apply `20261203120000_education_admissions_foundation.sql` in a disposable database before exercising the server workflows. No hosted database migration is applied by this change.

See `docs/engineering/EDUCATION-MANAGEMENT-PROGRESS.md` for verified scope and remaining batches.
