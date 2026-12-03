import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyMember, assertCompanyPermission } from "@/lib/assert-company-access";
import { companyIdOf, callRpc } from "@/lib/planning/rpc";
import type { Permission } from "@/lib/permissions";
import {
  mapEducationResult,
  mapEducationWorkspace,
  type EducationWorkspace,
} from "@/lib/education/types";

export const EDUCATION_MIGRATION =
  "School & Education needs database update 20261203120000_education_admissions_foundation.sql.";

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
