# StreakBooks School & Education Management

Updated 2026-11-28. This tracker records the local `codex/education-management-foundation` branch. A code-complete screen is not a verified live workflow. The module is not production-ready.

## Current progress

**Verified production acceptance: 0%.** The first foundation slice is implemented locally, but no disposable PostgreSQL migration run, authenticated browser session, staging deployment, or production verification has been completed. Local code and static checks are tracked separately below. The raw client-bootstrap ceiling was reviewed and increased from 1,050,000 to 1,052,000 bytes for the new router and permission metadata; the gzip ceiling remains 320,000 bytes.

### Required progress areas

| Area                       | Local implementation                                                                                                                                    | Verification state                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Functional implementation  | Institution setup; campus and academic-year setup; application intake; review, waitlist, offer, acceptance; atomic student enrolment; student directory | Implemented locally; workflow unverified against a database       |
| Frontend                   | Overview, admissions, students, academics and institution settings routes                                                                               | Implemented locally; desktop/tablet/mobile browser review pending |
| Backend                    | Authenticated server functions and permission-checked RPCs                                                                                              | Implemented locally; database/API execution pending               |
| Database                   | Versioned schema, unique constraints, audit records and tenant/permission RLS                                                                           | Migration pending; isolation tests not run                        |
| Accounting                 | No fee billing or financial posting in this batch                                                                                                       | Not implemented                                                   |
| UI/UX                      | Shared `ListWorkspace`, page header, sub-navigation, labelled forms, loading/error/empty states                                                         | Source-level only; visual/accessibility review pending            |
| Automation                 | No scheduled jobs or AI actions in this batch                                                                                                           | Not implemented                                                   |
| Security                   | Server permission checks; company-scoped composite foreign keys; read policies per permission; no direct table writes                                   | Static design only; cross-tenant and denied-path tests pending    |
| Testing                    | Unit, full repository, module, navigation, UI, bundle, migration-identity, typecheck and lint gates run                                                   | Local gates pass; database/E2E tests pending                      |
| GitHub / Supabase / Vercel | Local feature branch only                                                                                                                               | No commit, PR, hosted migration, or deployment                    |
| Production readiness       | None                                                                                                                                                    | Not verified                                                      |

## Feature coverage

| Directive areas                                                                    | Current status                                                                                                                                       |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Education dashboard                                                                | Partial: setup status and permitted aggregate counts only                                                                                            |
| Institution management                                                             | Partial: institution identity and campuses; legal-entity consolidation and campus permissions pending                                                |
| Admission management                                                               | Partial: internal intake and decisions; online applications, documents, interviews, eligibility, refunds, conversion analytics pending               |
| Student information                                                                | Partial: core student identity and admission-linked enrolment; 360 profile, guardian relationships, history, transfers and alumni conversion pending |
| Academic management                                                                | Partial: campus-specific academic years; terms, programmes, classes and curriculum pending                                                           |
| Classes, attendance, timetable, examinations, gradebook, assignments               | Not implemented                                                                                                                                      |
| Fees, billing, collections, scholarships, sponsorships, refunds and statements     | Not implemented; no financial amounts or invoices are created                                                                                        |
| Staff, HR, attendance and payroll                                                  | Not implemented in Education; existing StreakBooks HR/Payroll remains separate                                                                       |
| Expenses, procurement, inventory, assets, library, transport, hostel and cafeteria | Not implemented in Education                                                                                                                         |
| Budgets, grants/funds, documents, communications and certificates                  | Not implemented                                                                                                                                      |
| Parent, student, teacher and staff portals                                         | Not implemented                                                                                                                                      |
| Alumni, health/welfare, events, compliance and reports                             | Not implemented                                                                                                                                      |
| AI, automation, integrations, imports/exports and global localisation              | Not implemented                                                                                                                                      |

## Foundation workflow and controls

The current workflow is: set institution identity → add campus → create academic year → record application → review/waitlist/offer → accept offer → enrol student. Enrolment creates the student, enrolment and audit record in one PostgreSQL transaction. Application creation uses an idempotency key. Student and guardian contact data is only returned to users with the matching education permission; the dashboard uses aggregate counts and hides counts without the corresponding view permission.

All Education records are company-scoped. Direct table writes are revoked; mutation functions require authentication, company membership and the relevant permission. Sensitive health/safeguarding records are intentionally absent. Financial workflows must later use existing StreakBooks invoice, payment, bank and posting services; this migration does not create an education ledger or post journals.

Migration: `supabase/migrations/20261203120000_education_admissions_foundation.sql`. This version follows the current production migration history. Rollback has not been automated. It must only be performed on an isolated fixture after confirming no downstream data depends on these tables; hosted rollback is not authorized by this change.

## Benchmark notes

This initial desk review informs workflow priorities, not a claim that the products below were exhaustively audited. Repeated product patterns include an application-to-enrolment pipeline, family-linked records, configurable academic calendars, policy-driven student billing, staff/parent/student portals, role-specific access and a connected finance layer. StreakBooks should preserve its original interaction design and reuse its own accounting engine.

- [Fedena feature tour](https://fedena.com/feature-tour) groups student/admission management with timetables, attendance, examinations, finance, hostel, library and transport.
- [PowerSchool SIS](https://www1.powerschool.com/solutions/student-information/powerschool-sis/) emphasizes configurable records, enrollment, family portals, scheduling, attendance, grading and reporting.
- [Frappe Education overview](https://docs.frappe.io/education/introduction) and [fees guide](https://docs.frappe.io/education/fees) show education-specific objects connected to ERP finance rather than a parallel accounting engine.
- [OpenEduCat accounting documentation](https://newdocs.openeducat.org/features/erp/accounting/) highlights student receivables, automated fee journals, cost centres and vendor workflows.
- [FACTS school platform](https://factsmgt.com/au/) connects student/caregiver identity, academic operations, family engagement and financial management.
- [Blackbaud admissions process](https://webfiles-sc1.blackbaud.com/files/support/helpfiles/education/higher-ed/content/ems-admissions-process-overview.html) covers inquiry forms, checklists, tests, interviews, financial aid and explicit accept/waitlist/reject decisions.
- [Infinite Campus student profile](https://kb.infinitecampus.com/help/campus-instruction-getting-started-study-guide) presents grades, attendance, schedule and contacts under role-specific rights.

Further reviews remain for Classter, Teachmint, Odoo, Alma, Veracross, Ellucian and other named products before the relevant workflow batches are designed. Feature availability and regional compliance claims require direct verification before launch.

## Next implementation batches

1. Disposable-database validation, route/access review and server-side pagination/search for admissions and students.
2. Fee catalogues, schedules, invoices and student subledger linked to StreakBooks AR; accounting policy mapping, payment allocation, receipts, refunds/reversals and period-lock checks.
3. Procurement/expenses/budgets, reusing existing purchasing, banking, payroll, inventory and fixed-asset services.
4. Academic operations: terms, classes, subjects, teacher assignment, attendance, timetable, examinations and gradebook.
5. Guardian relationships and role-scoped parent/student/teacher portals; secure document storage and consent/access revocation.
6. Reports, import/export, communications, integrations, regional configuration and human-reviewed automation.
7. Authenticated browser, accessibility, responsive, performance, RLS and cross-tenant verification; staging migration/deployment; production readiness review.

## New-module Definition of Done

| Gate                                                     | Result                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Route coverage in router and `MODULE_REGISTRY`           | Implemented locally; generated route tree and route contract checks pass                           |
| `AppShell`, `PageHeader`, `ListWorkspace`, shared tokens | Implemented locally; visual review pending                                                          |
| Loading, empty, error, forbidden states                  | Implemented in source; static UI checks pass; browser review pending                               |
| Real actions / fail-closed behaviour                     | Initial institution, academic-year, admissions and enrolment RPCs implemented; DB execution pending |
| RBAC/RLS and tenant isolation                            | Policies and server checks implemented; tests pending                                               |
| Permission catalogue, role matrix and migration seed     | Implemented locally; module permission and navigation checks pass                                   |
| Migration / rollback                                     | Versioned migration added; disposable DB and rollback verification pending                          |
| Responsive accessibility                                 | Semantic labels and native links added; keyboard/screen-reader/device review pending                |
| Tests and screenshots                                    | Unit and repository test suites pass; screenshots and browser verification pending                 |
| Originality/license review                               | No external assets introduced                                                                       |
| Docs updated                                             | This tracker and module README added                                                                |
| Merge evidence                                           | No commit or PR                                                                                     |
