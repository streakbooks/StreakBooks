import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyMember, assertCompanyPermission } from "@/lib/assert-company-access";
import { companyIdOf, callRpc } from "@/lib/planning/rpc";
import { assertUuid } from "@/lib/company-validation";
import type { Permission } from "@/lib/permissions";
import {
  educationTranscriptFilename,
  educationTranscriptToCsv,
} from "@/lib/education/transcript-export";
import {
  mapEducationResult,
  mapEducationAcademicCatalogue,
  mapEducationTimetable,
  mapEducationAttendanceRegister,
  mapEducationFeeWorkspace,
  mapEducationScholarshipWorkspace,
  mapEducationStudentScholarshipHistory,
  mapEducationExamsWorkspace,
  mapEducationTeacherSubstitutions,
  mapEducationWorkspace,
  type EducationAcademicCatalogue,
  type EducationTimetable,
  type EducationWorkspace,
  type EducationFeeWorkspace,
  type EducationFeeOptions,
  type EducationScholarshipWorkspace,
  type EducationStudentScholarshipHistory,
  type EducationExamsWorkspace,
  type EducationStudentLifecycleEvent,
  type EducationStudentProfile,
} from "@/lib/education/types";

export const EDUCATION_MIGRATION =
  "School & Education needs migrations 20261128290000_education_admissions_foundation.sql, 20261128291000_education_academic_terms.sql, 20261128292000_education_classes_subjects.sql, 20261128293000_education_teacher_assignments.sql, 20261128294000_education_class_placement.sql, 20261128295000_education_timetable.sql, 20261128296000_education_attendance.sql, 20261128297000_education_fee_billing.sql, 20261128298000_education_teacher_substitutions.sql, 20261128299000_education_exams_gradebook.sql, 20261129000000_education_guardian_management.sql, 20261129010000_education_student_lifecycle.sql, 20261129020000_education_student_profile.sql and 20261129030000_education_scholarships.sql.";

type Supabase = Parameters<typeof assertCompanyMember>[0];
async function guard(supabase: Supabase, companyId: string, permission: Permission) {
  await assertCompanyMember(supabase, companyId);
  await assertCompanyPermission(supabase, companyId, permission);
}

function payloadOf(input: { companyId: string; payload?: Record<string, unknown> }) {
  const payload = input.payload ?? {};
  if (JSON.stringify(payload).length > 20_000) throw new Error("That request is too large.");
  return { companyId: companyIdOf(input), payload };
}

export const getEducationWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationWorkspace> => {
    await guard(context.supabase, data.companyId, "education.view");
    const value = await callRpc<unknown>(
      context.supabase,
      "education_workspace",
      { _company_id: data.companyId },
      EDUCATION_MIGRATION,
    );
    return mapEducationWorkspace(value);
  });

export const getEducationAcademicCatalogue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationAcademicCatalogue> => {
    await guard(context.supabase, data.companyId, "education.view");
    return mapEducationAcademicCatalogue(
      await callRpc<unknown>(
        context.supabase,
        "education_academic_catalogue",
        { _company_id: data.companyId },
        EDUCATION_MIGRATION,
      ),
    );
  });

function command(permission: Permission, rpc: string) {
  return createServerFn({ method: "POST" })
    .middleware([requireSupabaseAuth])
    .validator(payloadOf)
    .handler(async ({ data, context }) => {
      await guard(context.supabase, data.companyId, permission);
      const value = await callRpc<unknown>(
        context.supabase,
        rpc,
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      );
      return mapEducationResult(value);
    });
}

export const saveEducationSettings = command(
  "education.settings.manage",
  "education_save_settings",
);
export const createEducationCampus = command(
  "education.settings.manage",
  "education_create_campus",
);
export const createEducationAcademicYear = command(
  "education.academics.manage",
  "education_create_academic_year",
);
export const setEducationAcademicYearStatus = command(
  "education.academics.manage",
  "education_set_academic_year_status",
);
export const saveEducationAcademicTerm = command(
  "education.academics.manage",
  "education_save_academic_term",
);
export const setEducationAcademicTermStatus = command(
  "education.academics.manage",
  "education_set_academic_term_status",
);
export const createEducationClassSection = command(
  "education.academics.manage",
  "education_create_class_section",
);
export const setEducationClassSectionStatus = command(
  "education.academics.manage",
  "education_set_class_section_status",
);
export const createEducationSubject = command(
  "education.academics.manage",
  "education_create_subject",
);
export const assignEducationClassSubject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(payloadOf)
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.academics.manage");
    if (data.payload["teacher_employee_id"] || data.payload["clear_teacher"] === true) {
      await guard(context.supabase, data.companyId, "payroll.view");
    }
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_assign_class_subject",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const assignEducationStudentClass = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(payloadOf)
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.students.manage");
    await guard(context.supabase, data.companyId, "education.academics.manage");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_assign_student_class",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });

export const addEducationStudentGuardian = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(payloadOf)
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.students.view");
    await guard(context.supabase, data.companyId, "education.students.manage");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_add_student_guardian",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });

export const changeEducationStudentLifecycle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(payloadOf)
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.students.view");
    await guard(context.supabase, data.companyId, "education.students.manage");
    if (data.payload["event_type"] === "transfer") {
      await guard(context.supabase, data.companyId, "education.academics.manage");
    }
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_change_student_lifecycle",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });

export const getEducationStudentLifecycle = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; studentId: string }) => ({
    companyId: companyIdOf(input),
    studentId: assertUuid(input.studentId, "student"),
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.students.view");
    return callRpc<EducationStudentLifecycleEvent[]>(
      context.supabase,
      "education_student_lifecycle_workspace",
      { _company_id: data.companyId, _student_id: data.studentId },
      EDUCATION_MIGRATION,
    );
  });

export const getEducationStudentProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; studentId: string }) => ({
    companyId: companyIdOf(input),
    studentId: assertUuid(input.studentId, "student"),
  }))
  .handler(async ({ data, context }): Promise<EducationStudentProfile> => {
    await guard(context.supabase, data.companyId, "education.students.view");
    return callRpc<EducationStudentProfile>(
      context.supabase,
      "education_student_profile",
      { _company_id: data.companyId, _student_id: data.studentId },
      EDUCATION_MIGRATION,
    );
  });

export const exportEducationStudentTranscript = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; studentId: string }) => ({
    companyId: companyIdOf(input),
    studentId: assertUuid(input.studentId, "student"),
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.students.view");
    await guard(context.supabase, data.companyId, "education.exams.view");
    const profile = await callRpc<EducationStudentProfile>(
      context.supabase,
      "education_student_profile",
      { _company_id: data.companyId, _student_id: data.studentId },
      EDUCATION_MIGRATION,
    );
    if (!profile.access.exams)
      throw new Error("Examination view permission is required to export a transcript.");
    if (profile.results.length >= 500)
      throw new Error(
        "This transcript exceeds the complete-export limit; no partial file was created.",
      );

    const { data: company, error: companyError } = await context.supabase
      .from("companies" as never)
      .select("name" as never)
      .eq("id" as never, data.companyId as never)
      .maybeSingle();
    if (companyError) throw new Error("Could not load the organisation name for the transcript.");
    const companyName = (company as { name?: string } | null)?.name ?? "Organisation";
    const csv = educationTranscriptToCsv(profile, companyName);
    const { error: auditError } = await context.supabase.rpc(
      "record_app_audit_event" as never,
      {
        _company_id: data.companyId,
        _action: "export",
        _entity_type: "education_student_transcript",
        _entity_id: data.studentId,
        _details: { export_format: "csv", result_count: profile.results.length },
      } as never,
    );
    if (auditError)
      throw new Error("Transcript export could not be audited; no download was created.");
    return {
      filename: educationTranscriptFilename(profile.student.student_number),
      csv,
      rowCount: profile.results.length,
    };
  });

export const getEducationStudentScholarshipHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; studentId: string }) => ({
    companyId: companyIdOf(input),
    studentId: assertUuid(input.studentId, "student"),
  }))
  .handler(async ({ data, context }): Promise<EducationStudentScholarshipHistory> => {
    await guard(context.supabase, data.companyId, "education.students.view");
    await guard(context.supabase, data.companyId, "education.fees.view");
    return mapEducationStudentScholarshipHistory(
      await callRpc<unknown>(
        context.supabase,
        "education_student_scholarship_history",
        { _company_id: data.companyId, _student_id: data.studentId },
        EDUCATION_MIGRATION,
      ),
    );
  });

export const getEducationTimetable = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationTimetable> => {
    await guard(context.supabase, data.companyId, "education.view");
    return mapEducationTimetable(
      await callRpc<unknown>(
        context.supabase,
        "education_timetable",
        { _company_id: data.companyId },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const createEducationClassroom = command(
  "education.academics.manage",
  "education_create_classroom",
);
export const createEducationTimetableSlot = command(
  "education.academics.manage",
  "education_create_timetable_slot",
);
export const deleteEducationTimetableSlot = command(
  "education.academics.manage",
  "education_delete_timetable_slot",
);
export const getEducationTeacherSubstitutions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.view");
    await guard(context.supabase, data.companyId, "payroll.view");
    return mapEducationTeacherSubstitutions(
      await callRpc<unknown>(
        context.supabase,
        "education_teacher_substitution_workspace",
        { _company_id: data.companyId },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const saveEducationTeacherSubstitution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; payload: Record<string, unknown> }) => {
    const payload = input.payload ?? {};
    const requestedStatus = payload["status"];
    if (
      requestedStatus !== undefined &&
      !["scheduled", "cancelled"].includes(String(requestedStatus))
    ) {
      throw new Error("Choose a valid substitution status.");
    }
    const status = requestedStatus === "cancelled" ? "cancelled" : "scheduled";
    const substituteDate = String(payload["substitute_date"] ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(substituteDate))
      throw new Error("Choose a valid substitution date.");
    return {
      companyId: companyIdOf(input),
      payload: {
        timetable_slot_id: assertUuid(
          String(payload["timetable_slot_id"] ?? ""),
          "timetable period",
        ),
        substitute_date: substituteDate,
        substitute_employee_id: payload["substitute_employee_id"]
          ? assertUuid(String(payload["substitute_employee_id"]), "substitute teacher")
          : null,
        reason: String(payload["reason"] ?? "")
          .trim()
          .slice(0, 500),
        status,
      },
    };
  })
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.academics.manage");
    await guard(context.supabase, data.companyId, "payroll.view");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_save_teacher_substitution",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const getEducationAttendanceRegister = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; classSectionId: string; attendanceDate: string }) => ({
    companyId: companyIdOf(input),
    classSectionId: input.classSectionId,
    attendanceDate: input.attendanceDate,
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.attendance.view");
    return mapEducationAttendanceRegister(
      await callRpc<unknown>(
        context.supabase,
        "education_attendance_register",
        {
          _company_id: data.companyId,
          _class_section_id: data.classSectionId,
          _attendance_date: data.attendanceDate,
        },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const saveEducationDailyAttendance = command(
  "education.attendance.manage",
  "education_save_daily_attendance",
);
export const getEducationExamsWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationExamsWorkspace> => {
    await guard(context.supabase, data.companyId, "education.exams.view");
    await guard(context.supabase, data.companyId, "education.students.view");
    return mapEducationExamsWorkspace(
      await callRpc<unknown>(
        context.supabase,
        "education_exams_workspace",
        {
          _company_id: data.companyId,
        },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const saveEducationGradeScale = command(
  "education.exams.manage",
  "education_save_grade_scale",
);
export const saveEducationAssessment = command(
  "education.exams.manage",
  "education_save_assessment",
);
export const activateEducationGradeScale = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; scaleId: string }) => ({
    companyId: companyIdOf(input),
    scaleId: assertUuid(input.scaleId, "grade scale"),
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.exams.manage");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_activate_grade_scale",
        {
          _company_id: data.companyId,
          _scale_id: data.scaleId,
        },
        EDUCATION_MIGRATION,
      ),
    );
  });
function examAction(rpc: string) {
  return createServerFn({ method: "POST" })
    .middleware([requireSupabaseAuth])
    .validator((input: { companyId: string; assessmentId: string }) => ({
      companyId: companyIdOf(input),
      assessmentId: assertUuid(input.assessmentId, "assessment"),
    }))
    .handler(async ({ data, context }) => {
      await guard(context.supabase, data.companyId, "education.exams.manage");
      return mapEducationResult(
        await callRpc<unknown>(
          context.supabase,
          rpc,
          {
            _company_id: data.companyId,
            _assessment_id: data.assessmentId,
          },
          EDUCATION_MIGRATION,
        ),
      );
    });
}
export const scheduleEducationAssessment = examAction("education_schedule_assessment");
export const publishEducationAssessment = examAction("education_publish_assessment");
export const saveEducationAssessmentResults = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      assessmentId: string;
      entries: Array<Record<string, unknown>>;
    }) => {
      if (!Array.isArray(input.entries) || input.entries.length > 1000)
        throw new Error("Choose a valid assessment roster.");
      return {
        companyId: companyIdOf(input),
        assessmentId: assertUuid(input.assessmentId, "assessment"),
        entries: input.entries.map((entry) => ({
          enrolment_id: assertUuid(String(entry["enrolment_id"] ?? ""), "student enrolment"),
          result_status: ["graded", "absent", "exempt"].includes(String(entry["result_status"]))
            ? String(entry["result_status"])
            : "",
          marks: entry["marks"] == null || entry["marks"] === "" ? null : Number(entry["marks"]),
        })),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.exams.manage");
    await guard(context.supabase, data.companyId, "education.students.view");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_save_assessment_results",
        {
          _company_id: data.companyId,
          _assessment_id: data.assessmentId,
          _payload: data.entries,
        },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const getEducationFeeWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationFeeWorkspace> => {
    await guard(context.supabase, data.companyId, "education.fees.view");
    await guard(context.supabase, data.companyId, "education.students.view");
    return mapEducationFeeWorkspace(
      await callRpc<unknown>(
        context.supabase,
        "education_fee_workspace",
        { _company_id: data.companyId },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const getEducationFeeOptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationFeeOptions> => {
    await guard(context.supabase, data.companyId, "education.fees.manage");
    const [accountResult, taxResult, customerResult, companyResult] = await Promise.all([
      context.supabase
        .from("accounts" as never)
        .select("id, code, name, account_type" as never)
        .eq("company_id" as never, data.companyId as never)
        .eq("is_active" as never, true as never)
        .eq("is_postable" as never, true as never)
        .eq("is_control" as never, false as never)
        .in("account_type" as never, ["income", "revenue"] as never)
        .order("code" as never),
      context.supabase
        .from("tax_codes" as never)
        .select("id, code, name, applies_to, is_active, tax_rates(rate_bps, is_active)" as never)
        .eq("company_id" as never, data.companyId as never)
        .eq("is_active" as never, true as never)
        .in("applies_to" as never, ["sales", "both"] as never)
        .order("code" as never),
      context.supabase
        .from("contacts" as never)
        .select("id, name, email" as never)
        .eq("company_id" as never, data.companyId as never)
        .eq("is_active" as never, true as never)
        .is("archived_at" as never, null as never)
        .in("kind" as never, ["customer", "both"] as never)
        .order("name" as never)
        .limit(1000),
      context.supabase
        .from("companies" as never)
        .select("base_currency" as never)
        .eq("id" as never, data.companyId as never)
        .maybeSingle(),
    ]);
    if (accountResult.error) throw new Error(accountResult.error.message);
    if (taxResult.error) throw new Error(taxResult.error.message);
    if (customerResult.error) throw new Error(customerResult.error.message);
    if (companyResult.error) throw new Error(companyResult.error.message);
    const accounts = (accountResult.data ?? []) as unknown as EducationFeeOptions["accounts"];
    const rawTaxCodes = (taxResult.data ?? []) as unknown as Array<{
      id: string;
      code: string;
      name: string;
      tax_rates: { rate_bps: number; is_active: boolean } | null;
    }>;
    const customers = (customerResult.data ?? []) as unknown as EducationFeeOptions["customers"];
    const company = companyResult.data as unknown as { base_currency?: string } | null;
    if (!company?.base_currency) throw new Error("Organisation currency is unavailable.");
    return {
      base_currency: company.base_currency.toUpperCase(),
      accounts,
      tax_codes: rawTaxCodes
        .filter((code) => code.tax_rates?.is_active)
        .map((code) => ({
          id: code.id,
          code: code.code,
          name: code.name,
          rate_bps: Number(code.tax_rates?.rate_bps ?? 0),
        })),
      customers,
    };
  });
export const getEducationScholarshipWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: companyIdOf(input) }))
  .handler(async ({ data, context }): Promise<EducationScholarshipWorkspace> => {
    await guard(context.supabase, data.companyId, "education.fees.view");
    await guard(context.supabase, data.companyId, "education.students.view");
    return mapEducationScholarshipWorkspace(
      await callRpc<unknown>(
        context.supabase,
        "education_scholarship_workspace",
        { _company_id: data.companyId },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const requestEducationScholarshipAward = command(
  "education.fees.manage",
  "education_request_scholarship_award",
);
export const setEducationScholarshipStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; awardId: string; status: string }) => ({
    companyId: companyIdOf(input),
    awardId: assertUuid(input.awardId, "scholarship award"),
    status: ["approved", "suspended", "cancelled"].includes(input.status) ? input.status : "",
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.fees.manage");
    if (!data.status) throw new Error("Choose an allowed scholarship status.");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_set_scholarship_status",
        { _company_id: data.companyId, _award_id: data.awardId, _status: data.status },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const saveEducationStudentBillingContact = command(
  "education.fees.manage",
  "education_save_student_billing_contact",
);
export const saveEducationFeeItem = command("education.fees.manage", "education_save_fee_item");
export const saveEducationFeePlan = command("education.fees.manage", "education_save_fee_plan");
export const saveEducationFeeInstallment = command(
  "education.fees.manage",
  "education_save_fee_installment",
);
export const activateEducationFeePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; planId: string }) => ({
    companyId: companyIdOf(input),
    planId: assertUuid(input.planId, "fee plan"),
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.fees.manage");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_activate_fee_plan",
        { _company_id: data.companyId, _plan_id: data.planId },
        EDUCATION_MIGRATION,
      ),
    );
  });
export const generateEducationFeeInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; enrolmentId: string; installmentId: string }) => ({
    companyId: companyIdOf(input),
    enrolmentId: assertUuid(input.enrolmentId, "enrolment"),
    installmentId: assertUuid(input.installmentId, "fee installment"),
  }))
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.fees.manage");
    await guard(context.supabase, data.companyId, "education.students.view");
    await guard(context.supabase, data.companyId, "sales.draft");
    const value = (await callRpc<unknown>(
      context.supabase,
      "education_generate_fee_invoice",
      {
        _company_id: data.companyId,
        _enrolment_id: data.enrolmentId,
        _installment_id: data.installmentId,
      },
      EDUCATION_MIGRATION,
    )) as Record<string, unknown>;
    return {
      id: typeof value["id"] === "string" ? value["id"] : "",
      feeInvoiceId: typeof value["fee_invoice_id"] === "string" ? value["fee_invoice_id"] : "",
      number: typeof value["number"] === "string" ? value["number"] : null,
      status: typeof value["status"] === "string" ? value["status"] : "unknown",
      replayed: value["replayed"] === true,
    };
  });
export const createEducationAdmission = command(
  "education.admissions.manage",
  "education_create_admission",
);
export const decideEducationAdmission = command(
  "education.admissions.manage",
  "education_decide_admission",
);
export const enrolEducationAdmission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(payloadOf)
  .handler(async ({ data, context }) => {
    await guard(context.supabase, data.companyId, "education.admissions.manage");
    await guard(context.supabase, data.companyId, "education.students.manage");
    return mapEducationResult(
      await callRpc<unknown>(
        context.supabase,
        "education_enrol_admission",
        { _company_id: data.companyId, _payload: data.payload },
        EDUCATION_MIGRATION,
      ),
    );
  });
