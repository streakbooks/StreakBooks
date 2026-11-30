export type EducationCampus = { id: string; code: string; name: string; status: string };
export type EducationYear = {
  id: string;
  campus_id: string | null;
  code: string;
  name: string;
  starts_on: string;
  ends_on: string;
  status: string;
};
export type EducationTerm = {
  id: string;
  academic_year_id: string;
  term_number: number;
  code: string;
  name: string;
  starts_on: string;
  ends_on: string;
  status: string;
};
export type EducationClassSection = {
  id: string;
  campus_id: string;
  academic_year_id: string;
  code: string;
  name: string;
  grade_level: string;
  capacity: number;
  status: string;
};
export type EducationSubject = {
  id: string;
  code: string;
  name: string;
  subject_group: string | null;
  status: string;
};
export type EducationClassSubject = {
  id: string;
  class_section_id: string;
  subject_id: string;
  weekly_periods: number;
  subject_code: string;
  subject_name: string;
  teacher_employee_id: string | null;
  teacher_name: string | null;
};
export type EducationTeacherOption = {
  id: string;
  first_name: string;
  last_name: string;
  designation: string | null;
};
export type EducationAcademicCatalogue = {
  class_sections: EducationClassSection[];
  subjects: EducationSubject[];
  class_subjects: EducationClassSubject[];
  teachers: EducationTeacherOption[];
};
export type EducationClassroom = {
  id: string;
  campus_id: string;
  code: string;
  name: string;
  capacity: number;
  status: string;
};
export type EducationTimetableSlot = {
  id: string;
  class_section_id: string;
  class_name: string;
  class_code: string;
  class_subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_name: string | null;
  classroom_id: string | null;
  classroom_name: string | null;
  day_of_week: number;
  starts_at: string;
  ends_at: string;
};
export type EducationTimetable = {
  classrooms: EducationClassroom[];
  slots: EducationTimetableSlot[];
};
export type EducationTeacherSubstitution = {
  id: string;
  timetable_slot_id: string;
  substitute_date: string;
  class_name: string;
  subject_name: string;
  starts_at: string;
  ends_at: string;
  original_teacher_name: string;
  substitute_employee_id: string;
  substitute_teacher_name: string;
  reason: string;
  status: "scheduled" | "cancelled" | "completed";
};
export type EducationAttendanceEntry = {
  enrolment_id: string;
  student_id: string;
  student_number: string;
  first_name: string;
  last_name: string;
  status: "present" | "absent" | "late" | "excused" | null;
};
export type EducationAttendanceRegister = {
  class_section_id: string;
  class_name: string;
  class_code: string;
  attendance_date: string;
  can_submit: boolean;
  session_id: string | null;
  submitted_at: string | null;
  roster: EducationAttendanceEntry[];
  summary: Record<string, number>;
};
export type EducationFeeItem = {
  id: string;
  code: string;
  name: string;
  revenue_account_id: string;
  revenue_account_code: string;
  revenue_account_name: string;
  tax_code_id: string | null;
  tax_code: string | null;
  status: "active" | "archived";
};
export type EducationFeeInstallmentLine = {
  id: string;
  fee_item_id: string;
  description: string;
  revenue_account_id: string;
  tax_code_id: string | null;
  amount_minor: number;
};
export type EducationFeeInvoice = {
  id: string;
  enrolment_id: string;
  student_id: string;
  student_number: string;
  student_name: string;
  sales_invoice_id: string;
  invoice_number: string | null;
  invoice_status: string;
  currency_code: string;
  total_minor: number;
  amount_paid_minor: number;
  amount_credited_minor: number;
  due_date: string;
};
export type EducationFeeInstallment = {
  id: string;
  installment_number: number;
  name: string;
  due_date: string;
  lines: EducationFeeInstallmentLine[];
  invoices: EducationFeeInvoice[];
};
export type EducationFeePlan = {
  id: string;
  academic_year_id: string;
  campus_id: string;
  class_section_id: string | null;
  code: string;
  name: string;
  currency_code: string;
  status: "draft" | "active" | "archived";
  installments: EducationFeeInstallment[];
};
export type EducationBillingStudent = {
  enrolment_id: string;
  student_id: string;
  student_number: string;
  student_name: string;
  academic_year_id: string;
  campus_id: string;
  class_section_id: string | null;
  class_name: string | null;
  billing_contact_id: string | null;
  billing_contact_name: string | null;
};
export type EducationFeeWorkspace = {
  items: EducationFeeItem[];
  plans: EducationFeePlan[];
  billing_students: EducationBillingStudent[];
};
export type EducationScholarshipAward = {
  id: string;
  student_id: string;
  student_number: string;
  student_name: string;
  academic_year_id: string;
  academic_year: string;
  name: string;
  discount_bps: number;
  annual_cap_minor: number | null;
  used_minor: number;
  reason: string;
  status: "pending" | "approved" | "suspended" | "cancelled";
  requested_by: string;
  reviewed_by: string | null;
  requested_at: string;
  reviewed_at: string | null;
};
export type EducationScholarshipWorkspace = { awards: EducationScholarshipAward[] };
export type EducationStudentScholarshipHistory = {
  awards: (Omit<
    EducationScholarshipAward,
    "student_id" | "student_number" | "student_name" | "requested_by" | "reviewed_by"
  > & {
    applications: {
      sales_invoice_id: string;
      invoice_number: string | null;
      invoice_date: string;
      invoice_status: string;
      discount_minor: number;
      subtotal_before_minor: number;
      subtotal_after_minor: number;
      applied_at: string;
    }[];
  })[];
};
export type EducationFeeOptions = {
  base_currency: string;
  accounts: { id: string; code: string; name: string; account_type: string }[];
  tax_codes: { id: string; code: string; name: string; rate_bps: number }[];
  customers: { id: string; name: string; email: string | null }[];
};
export type EducationExamRosterEntry = {
  enrolment_id: string;
  student_number: string;
  first_name: string;
  last_name: string;
  result_status: "graded" | "absent" | "exempt" | null;
  marks: number | null;
  grade_code: string | null;
  is_passing: boolean | null;
};
export type EducationAssessment = {
  id: string;
  academic_year_id: string;
  class_section_id: string;
  class_subject_id: string;
  class_name: string;
  subject_name: string;
  code: string;
  name: string;
  category: string;
  scheduled_on: string;
  max_marks: number;
  passing_marks: number;
  status: "draft" | "scheduled" | "published" | "cancelled";
  result_count: number;
  roster: EducationExamRosterEntry[];
};
export type EducationGradeScale = {
  id: string;
  academic_year_id: string;
  code: string;
  name: string;
  status: string;
  bands: {
    id: string;
    code: string;
    label: string;
    minimum_percent: number;
    grade_point: number | null;
    is_passing: boolean;
  }[];
};
export type EducationExamsWorkspace = {
  scales: EducationGradeScale[];
  assessments: EducationAssessment[];
};
export type EducationAdmission = {
  id: string;
  campus_id: string;
  academic_year_id: string;
  application_number: string;
  applicant_first_name: string;
  applicant_last_name: string;
  guardian_name: string;
  guardian_email: string;
  submitted_on: string;
  status: string;
};
export type EducationStudent = {
  id: string;
  campus_id: string;
  student_number: string;
  first_name: string;
  last_name: string;
  status: string;
};
export type EducationGuardianLink = {
  student_id: string;
  guardian_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  relationship: string;
  is_primary: boolean;
};
export type EducationSettings = {
  institution_name: string;
  institution_kind: string;
  country_code: string;
  base_currency: string;
  timezone: string;
} | null;
export type EducationWorkspace = {
  settings: EducationSettings;
  campuses: EducationCampus[];
  academic_years: EducationYear[];
  academic_terms: EducationTerm[];
  admissions: EducationAdmission[];
  students: EducationStudent[];
  guardians: EducationGuardianLink[];
  enrolments: {
    id: string;
    student_id: string;
    campus_id: string;
    academic_year_id: string;
    class_section_id: string | null;
    status: string;
  }[];
  metrics: {
    applications: number | null;
    students: number | null;
    active_enrolments: number | null;
  };
};

export type EducationStudentLifecycleEvent = {
  id: string;
  event_type: "transfer" | "withdrawal";
  effective_on: string;
  reason: string;
  from_campus: string;
  to_campus: string | null;
  from_academic_year: string;
  to_academic_year: string | null;
  from_class: string | null;
  to_class: string | null;
  from_enrolment_id: string;
  to_enrolment_id: string | null;
  created_at: string;
};

export type EducationStudentProfile = {
  student: {
    id: string;
    student_number: string;
    first_name: string;
    last_name: string;
    preferred_name: string | null;
    date_of_birth: string | null;
    status: string;
    campus_id: string;
    campus_name: string;
    admission: {
      id: string;
      application_number: string;
      submitted_on: string;
      status: string;
      decided_at: string | null;
    } | null;
  };
  access: { attendance: boolean; exams: boolean; fees: boolean };
  guardians: {
    guardian_id: string;
    full_name: string;
    email: string;
    phone: string | null;
    relationship: string;
    is_primary: boolean;
  }[];
  siblings: {
    id: string;
    student_number: string;
    first_name: string;
    last_name: string;
    relationship: string;
  }[];
  enrolments: {
    id: string;
    status: string;
    enrolled_on: string;
    campus_id: string;
    campus_name: string;
    academic_year_id: string;
    academic_year: string;
    class_section_id: string | null;
    class_name: string | null;
    class_code: string | null;
  }[];
  attendance: {
    attendance_date: string;
    status: string;
    class_name: string;
    class_code: string;
    academic_year: string;
  }[];
  results: {
    assessment_id: string;
    assessment: string;
    category: string;
    scheduled_on: string;
    max_marks: number;
    passing_marks: number;
    result_status: string;
    marks: number | null;
    grade_code: string | null;
    grade_point: number | null;
    is_passing: boolean | null;
    subject: string;
    academic_year: string;
  }[];
  invoices: {
    id: string;
    enrolment_id: string;
    academic_year: string;
    invoice_id: string;
    invoice_number: string | null;
    status: string;
    currency_code: string;
    total_minor: string;
    amount_paid_minor: string;
    amount_credited_minor: string;
    balance_minor: string;
    due_date: string;
  }[];
  lifecycle: EducationStudentLifecycleEvent[];
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function records<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}
function clean<T>(value: T): T {
  return value;
}

function count(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function mapEducationWorkspace(value: unknown): EducationWorkspace {
  const raw = object(value);
  const settings = object(raw["settings"]);
  const hasSettings = typeof settings["institution_name"] === "string";
  return {
    settings: hasSettings
      ? {
          institution_name: String(settings["institution_name"]),
          institution_kind: String(settings["institution_kind"] ?? "school"),
          country_code: String(settings["country_code"] ?? "US"),
          base_currency: String(settings["base_currency"] ?? "USD"),
          timezone: String(settings["timezone"] ?? "UTC"),
        }
      : null,
    campuses: records<EducationCampus>(raw["campuses"]).map(clean),
    academic_years: records<EducationYear>(raw["academic_years"]).map(clean),
    academic_terms: records<EducationTerm>(raw["academic_terms"]).map(clean),
    admissions: records<EducationAdmission>(raw["admissions"]).map(clean),
    students: records<EducationStudent>(raw["students"]).map(clean),
    guardians: records<EducationGuardianLink>(raw["guardians"]).map(clean),
    enrolments: records<EducationWorkspace["enrolments"][number]>(raw["enrolments"]).map(clean),
    metrics: {
      applications: count(object(raw["metrics"])["applications"]),
      students: count(object(raw["metrics"])["students"]),
      active_enrolments: count(object(raw["metrics"])["active_enrolments"]),
    },
  };
}

export function mapEducationAcademicCatalogue(value: unknown): EducationAcademicCatalogue {
  const raw = object(value);
  return {
    class_sections: records<EducationClassSection>(raw["class_sections"]).map(clean),
    subjects: records<EducationSubject>(raw["subjects"]).map(clean),
    class_subjects: records<EducationClassSubject>(raw["class_subjects"]).map(clean),
    teachers: records<EducationTeacherOption>(raw["teachers"]).map(clean),
  };
}

export function mapEducationTimetable(value: unknown): EducationTimetable {
  const raw = object(value);
  return {
    classrooms: records<EducationClassroom>(raw["classrooms"]).map(clean),
    slots: records<EducationTimetableSlot>(raw["slots"]).map(clean),
  };
}

export function mapEducationTeacherSubstitutions(value: unknown): EducationTeacherSubstitution[] {
  const raw = object(value);
  const allowedStatuses = new Set(["scheduled", "cancelled", "completed"]);
  return records<Record<string, unknown>>(raw["items"]).map((item) => ({
    id: String(item["id"] ?? ""),
    timetable_slot_id: String(item["timetable_slot_id"] ?? ""),
    substitute_date: String(item["substitute_date"] ?? ""),
    class_name: String(item["class_name"] ?? ""),
    subject_name: String(item["subject_name"] ?? ""),
    starts_at: String(item["starts_at"] ?? ""),
    ends_at: String(item["ends_at"] ?? ""),
    original_teacher_name: String(item["original_teacher_name"] ?? ""),
    substitute_employee_id: String(item["substitute_employee_id"] ?? ""),
    substitute_teacher_name: String(item["substitute_teacher_name"] ?? ""),
    reason: String(item["reason"] ?? ""),
    status:
      typeof item["status"] === "string" && allowedStatuses.has(item["status"])
        ? (item["status"] as EducationTeacherSubstitution["status"])
        : "cancelled",
  }));
}

export function mapEducationAttendanceRegister(value: unknown): EducationAttendanceRegister {
  const raw = object(value);
  const allowedStatuses = new Set(["present", "absent", "late", "excused"]);
  const summary: Record<string, number> = {};
  for (const [key, value] of Object.entries(object(raw["summary"]))) {
    const parsed = count(value);
    if (parsed !== null) summary[key] = parsed;
  }
  return {
    class_section_id: String(raw["class_section_id"] ?? ""),
    class_name: String(raw["class_name"] ?? ""),
    class_code: String(raw["class_code"] ?? ""),
    attendance_date: String(raw["attendance_date"] ?? ""),
    can_submit: raw["can_submit"] === true,
    session_id: typeof raw["session_id"] === "string" ? raw["session_id"] : null,
    submitted_at: typeof raw["submitted_at"] === "string" ? raw["submitted_at"] : null,
    roster: records<Record<string, unknown>>(raw["roster"]).map((row) => ({
      enrolment_id: String(row["enrolment_id"] ?? ""),
      student_id: String(row["student_id"] ?? ""),
      student_number: String(row["student_number"] ?? ""),
      first_name: String(row["first_name"] ?? ""),
      last_name: String(row["last_name"] ?? ""),
      status:
        typeof row["status"] === "string" && allowedStatuses.has(row["status"])
          ? (row["status"] as EducationAttendanceEntry["status"])
          : null,
    })),
    summary,
  };
}

export function mapEducationFeeWorkspace(value: unknown): EducationFeeWorkspace {
  const raw = object(value);
  const allowedItemStatuses = new Set(["active", "archived"]);
  const allowedPlanStatuses = new Set(["draft", "active", "archived"]);
  return {
    items: records<Record<string, unknown>>(raw["items"]).map((item) => ({
      id: String(item["id"] ?? ""),
      code: String(item["code"] ?? ""),
      name: String(item["name"] ?? ""),
      revenue_account_id: String(item["revenue_account_id"] ?? ""),
      revenue_account_code: String(item["revenue_account_code"] ?? ""),
      revenue_account_name: String(item["revenue_account_name"] ?? ""),
      tax_code_id: typeof item["tax_code_id"] === "string" ? item["tax_code_id"] : null,
      tax_code: typeof item["tax_code"] === "string" ? item["tax_code"] : null,
      status:
        typeof item["status"] === "string" && allowedItemStatuses.has(item["status"])
          ? (item["status"] as EducationFeeItem["status"])
          : "archived",
    })),
    plans: records<Record<string, unknown>>(raw["plans"]).map((plan) => ({
      id: String(plan["id"] ?? ""),
      academic_year_id: String(plan["academic_year_id"] ?? ""),
      campus_id: String(plan["campus_id"] ?? ""),
      class_section_id:
        typeof plan["class_section_id"] === "string" ? plan["class_section_id"] : null,
      code: String(plan["code"] ?? ""),
      name: String(plan["name"] ?? ""),
      currency_code: String(plan["currency_code"] ?? ""),
      status:
        typeof plan["status"] === "string" && allowedPlanStatuses.has(plan["status"])
          ? (plan["status"] as EducationFeePlan["status"])
          : "draft",
      installments: records<Record<string, unknown>>(plan["installments"]).map((installment) => ({
        id: String(installment["id"] ?? ""),
        installment_number: count(installment["installment_number"]) ?? 0,
        name: String(installment["name"] ?? ""),
        due_date: String(installment["due_date"] ?? ""),
        lines: records<Record<string, unknown>>(installment["lines"]).map((line) => ({
          id: String(line["id"] ?? ""),
          fee_item_id: String(line["fee_item_id"] ?? ""),
          description: String(line["description"] ?? ""),
          revenue_account_id: String(line["revenue_account_id"] ?? ""),
          tax_code_id: typeof line["tax_code_id"] === "string" ? line["tax_code_id"] : null,
          amount_minor: count(line["amount_minor"]) ?? 0,
        })),
        invoices: records<Record<string, unknown>>(installment["invoices"]).map((invoice) => ({
          id: String(invoice["id"] ?? ""),
          enrolment_id: String(invoice["enrolment_id"] ?? ""),
          student_id: String(invoice["student_id"] ?? ""),
          student_number: String(invoice["student_number"] ?? ""),
          student_name: String(invoice["student_name"] ?? ""),
          sales_invoice_id: String(invoice["sales_invoice_id"] ?? ""),
          invoice_number:
            typeof invoice["invoice_number"] === "string" ? invoice["invoice_number"] : null,
          invoice_status: String(invoice["invoice_status"] ?? "unknown"),
          currency_code: String(invoice["currency_code"] ?? ""),
          total_minor: count(invoice["total_minor"]) ?? 0,
          amount_paid_minor: count(invoice["amount_paid_minor"]) ?? 0,
          amount_credited_minor: count(invoice["amount_credited_minor"]) ?? 0,
          due_date: String(invoice["due_date"] ?? ""),
        })),
      })),
    })),
    billing_students: records<Record<string, unknown>>(raw["billing_students"]).map((student) => ({
      enrolment_id: String(student["enrolment_id"] ?? ""),
      student_id: String(student["student_id"] ?? ""),
      student_number: String(student["student_number"] ?? ""),
      student_name: String(student["student_name"] ?? ""),
      academic_year_id: String(student["academic_year_id"] ?? ""),
      campus_id: String(student["campus_id"] ?? ""),
      class_section_id:
        typeof student["class_section_id"] === "string" ? student["class_section_id"] : null,
      class_name: typeof student["class_name"] === "string" ? student["class_name"] : null,
      billing_contact_id:
        typeof student["billing_contact_id"] === "string" ? student["billing_contact_id"] : null,
      billing_contact_name:
        typeof student["billing_contact_name"] === "string"
          ? student["billing_contact_name"]
          : null,
    })),
  };
}

export function mapEducationScholarshipWorkspace(value: unknown): EducationScholarshipWorkspace {
  const raw = object(value);
  const allowed = new Set(["pending", "approved", "suspended", "cancelled"]);
  return {
    awards: records<Record<string, unknown>>(raw["awards"]).map((award) => ({
      id: String(award["id"] ?? ""),
      student_id: String(award["student_id"] ?? ""),
      student_number: String(award["student_number"] ?? ""),
      student_name: String(award["student_name"] ?? ""),
      academic_year_id: String(award["academic_year_id"] ?? ""),
      academic_year: String(award["academic_year"] ?? ""),
      name: String(award["name"] ?? ""),
      discount_bps: count(award["discount_bps"]) ?? 0,
      annual_cap_minor: award["annual_cap_minor"] == null ? null : count(award["annual_cap_minor"]),
      used_minor: count(award["used_minor"]) ?? 0,
      reason: String(award["reason"] ?? ""),
      status:
        typeof award["status"] === "string" && allowed.has(award["status"])
          ? (award["status"] as EducationScholarshipAward["status"])
          : "pending",
      requested_by: String(award["requested_by"] ?? ""),
      reviewed_by: typeof award["reviewed_by"] === "string" ? award["reviewed_by"] : null,
      requested_at: String(award["requested_at"] ?? ""),
      reviewed_at: typeof award["reviewed_at"] === "string" ? award["reviewed_at"] : null,
    })),
  };
}

export function mapEducationStudentScholarshipHistory(
  value: unknown,
): EducationStudentScholarshipHistory {
  const raw = object(value);
  const allowed = new Set(["pending", "approved", "suspended", "cancelled"]);
  return {
    awards: records<Record<string, unknown>>(raw["awards"]).map((award) => ({
      id: String(award["id"] ?? ""),
      academic_year_id: String(award["academic_year_id"] ?? ""),
      academic_year: String(award["academic_year"] ?? ""),
      name: String(award["name"] ?? ""),
      discount_bps: count(award["discount_bps"]) ?? 0,
      annual_cap_minor: award["annual_cap_minor"] == null ? null : count(award["annual_cap_minor"]),
      used_minor: count(award["used_minor"]) ?? 0,
      reason: String(award["reason"] ?? ""),
      status:
        typeof award["status"] === "string" && allowed.has(award["status"])
          ? (award["status"] as EducationScholarshipAward["status"])
          : "pending",
      requested_at: String(award["requested_at"] ?? ""),
      reviewed_at: typeof award["reviewed_at"] === "string" ? award["reviewed_at"] : null,
      applications: records<Record<string, unknown>>(award["applications"]).map((application) => ({
        sales_invoice_id: String(application["sales_invoice_id"] ?? ""),
        invoice_number:
          typeof application["invoice_number"] === "string" ? application["invoice_number"] : null,
        invoice_date: String(application["invoice_date"] ?? ""),
        invoice_status: String(application["invoice_status"] ?? "unknown"),
        discount_minor: count(application["discount_minor"]) ?? 0,
        subtotal_before_minor: count(application["subtotal_before_minor"]) ?? 0,
        subtotal_after_minor: count(application["subtotal_after_minor"]) ?? 0,
        applied_at: String(application["applied_at"] ?? ""),
      })),
    })),
  };
}

export function mapEducationExamsWorkspace(value: unknown): EducationExamsWorkspace {
  const raw = object(value);
  return {
    scales: records<Record<string, unknown>>(raw["scales"]).map((scale) => ({
      id: String(scale["id"] ?? ""),
      academic_year_id: String(scale["academic_year_id"] ?? ""),
      code: String(scale["code"] ?? ""),
      name: String(scale["name"] ?? ""),
      status: String(scale["status"] ?? "draft"),
      bands: records<Record<string, unknown>>(scale["bands"]).map((band) => ({
        id: String(band["id"] ?? ""),
        code: String(band["code"] ?? ""),
        label: String(band["label"] ?? ""),
        minimum_percent: Number(band["minimum_percent"] ?? 0),
        grade_point: band["grade_point"] == null ? null : Number(band["grade_point"]),
        is_passing: band["is_passing"] === true,
      })),
    })),
    assessments: records<Record<string, unknown>>(raw["assessments"]).map((assessment) => ({
      id: String(assessment["id"] ?? ""),
      academic_year_id: String(assessment["academic_year_id"] ?? ""),
      class_section_id: String(assessment["class_section_id"] ?? ""),
      class_subject_id: String(assessment["class_subject_id"] ?? ""),
      class_name: String(assessment["class_name"] ?? ""),
      subject_name: String(assessment["subject_name"] ?? ""),
      code: String(assessment["code"] ?? ""),
      name: String(assessment["name"] ?? ""),
      category: String(assessment["category"] ?? "other"),
      scheduled_on: String(assessment["scheduled_on"] ?? ""),
      max_marks: Number(assessment["max_marks"] ?? 0),
      passing_marks: Number(assessment["passing_marks"] ?? 0),
      status: (["draft", "scheduled", "published", "cancelled"].includes(
        String(assessment["status"]),
      )
        ? assessment["status"]
        : "draft") as EducationAssessment["status"],
      result_count: count(assessment["result_count"]) ?? 0,
      roster: records<Record<string, unknown>>(assessment["roster"]).map((student) => ({
        enrolment_id: String(student["enrolment_id"] ?? ""),
        student_number: String(student["student_number"] ?? ""),
        first_name: String(student["first_name"] ?? ""),
        last_name: String(student["last_name"] ?? ""),
        result_status: (["graded", "absent", "exempt"].includes(String(student["result_status"]))
          ? student["result_status"]
          : null) as EducationExamRosterEntry["result_status"],
        marks: student["marks"] == null ? null : Number(student["marks"]),
        grade_code: typeof student["grade_code"] === "string" ? student["grade_code"] : null,
        is_passing: typeof student["is_passing"] === "boolean" ? student["is_passing"] : null,
      })),
    })),
  };
}

export function mapEducationResult(value: unknown): Record<string, string | null | boolean> {
  const row = object(value);
  return {
    id: typeof row["id"] === "string" ? row["id"] : null,
    status: typeof row["status"] === "string" ? row["status"] : null,
    class_section_id: typeof row["class_section_id"] === "string" ? row["class_section_id"] : null,
    application_number:
      typeof row["application_number"] === "string" ? row["application_number"] : null,
    student_number: typeof row["student_number"] === "string" ? row["student_number"] : null,
    term_number: typeof row["term_number"] === "number" ? String(row["term_number"]) : null,
  };
}
