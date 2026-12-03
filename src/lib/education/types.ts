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
export type EducationAdmission = {
  id: string;
  campus_id: string;
  academic_year_id: string;
  application_number: string;
  applicant_first_name: string | null;
  applicant_last_name: string | null;
  guardian_name: string | null;
  guardian_email: string | null;
  submitted_on: string;
  status: string;
};
export type EducationStudent = {
  id: string;
  campus_id: string;
  student_number: string;
  first_name: string | null;
  last_name: string | null;
  status: string;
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
  admissions: EducationAdmission[];
  students: EducationStudent[];
  enrolments: { id: string; student_id: string; academic_year_id: string; status: string }[];
  metrics: {
    applications: number | null;
    students: number | null;
    active_enrolments: number | null;
  };
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function text(row: Record<string, unknown>, key: string, fallback = ""): string {
  return typeof row[key] === "string" ? String(row[key]) : fallback;
}

function nullableText(row: Record<string, unknown>, key: string): string | null {
  return typeof row[key] === "string" ? String(row[key]) : null;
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
    campuses: records(raw["campuses"]).map((row) => ({
      id: text(row, "id"),
      code: text(row, "code"),
      name: text(row, "name"),
      status: text(row, "status"),
    })),
    academic_years: records(raw["academic_years"]).map((row) => ({
      id: text(row, "id"),
      campus_id: nullableText(row, "campus_id"),
      code: text(row, "code"),
      name: text(row, "name"),
      starts_on: text(row, "starts_on"),
      ends_on: text(row, "ends_on"),
      status: text(row, "status"),
    })),
    admissions: records(raw["admissions"]).map((row) => ({
      id: text(row, "id"),
      campus_id: text(row, "campus_id"),
      academic_year_id: text(row, "academic_year_id"),
      application_number: text(row, "application_number"),
      applicant_first_name: nullableText(row, "applicant_first_name"),
      applicant_last_name: nullableText(row, "applicant_last_name"),
      guardian_name: nullableText(row, "guardian_name"),
      guardian_email: nullableText(row, "guardian_email"),
      submitted_on: text(row, "submitted_on"),
      status: text(row, "status"),
    })),
    students: records(raw["students"]).map((row) => ({
      id: text(row, "id"),
      campus_id: text(row, "campus_id"),
      student_number: text(row, "student_number"),
      first_name: nullableText(row, "first_name"),
      last_name: nullableText(row, "last_name"),
      status: text(row, "status"),
    })),
    enrolments: records(raw["enrolments"]).map((row) => ({
      id: text(row, "id"),
      student_id: text(row, "student_id"),
      academic_year_id: text(row, "academic_year_id"),
      status: text(row, "status"),
    })),
    metrics: {
      applications: count(object(raw["metrics"])["applications"]),
      students: count(object(raw["metrics"])["students"]),
      active_enrolments: count(object(raw["metrics"])["active_enrolments"]),
    },
  };
}

export function mapEducationResult(value: unknown): Record<string, string | null | boolean> {
  const row = object(value);
  return {
    id: typeof row["id"] === "string" ? row["id"] : null,
    status: typeof row["status"] === "string" ? row["status"] : null,
    application_number:
      typeof row["application_number"] === "string" ? row["application_number"] : null,
    student_number: typeof row["student_number"] === "string" ? row["student_number"] : null,
  };
}
