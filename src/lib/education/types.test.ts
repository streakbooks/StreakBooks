import { describe, expect, it } from "vitest";
import { mapEducationWorkspace } from "@/lib/education/types";

describe("mapEducationWorkspace", () => {
  it("keeps the Education workspace response to the supported fields", () => {
    const result = mapEducationWorkspace({
      campuses: [
        { id: "campus-1", code: "NORTH", name: "North", status: "active", created_by: "secret" },
      ],
      academic_years: [
        {
          id: "year-1",
          campus_id: "campus-1",
          code: "2026",
          name: "2026–27",
          starts_on: "2026-06-01",
          ends_on: "2027-05-31",
          status: "active",
          created_by: "secret",
        },
      ],
      admissions: [
        {
          id: "application-1",
          campus_id: "campus-1",
          academic_year_id: "year-1",
          application_number: "APP-000001",
          applicant_first_name: "Asha",
          applicant_last_name: "Khan",
          guardian_name: "Parent",
          guardian_email: "parent@example.invalid",
          submitted_on: "2026-12-01",
          status: "submitted",
          idempotency_key: "private",
        },
      ],
      students: [
        {
          id: "student-1",
          campus_id: "campus-1",
          student_number: "STU-000001",
          first_name: "Asha",
          last_name: "Khan",
          status: "active",
          created_by: "secret",
        },
      ],
      enrolments: [
        {
          id: "enrolment-1",
          student_id: "student-1",
          academic_year_id: "year-1",
          status: "active",
          created_by: "secret",
        },
      ],
    });

    expect(result.campuses[0]).not.toHaveProperty("created_by");
    expect(result.academic_years[0]).not.toHaveProperty("created_by");
    expect(result.admissions[0]).not.toHaveProperty("idempotency_key");
    expect(result.students[0]).not.toHaveProperty("created_by");
    expect(result.enrolments[0]).not.toHaveProperty("created_by");
  });

  it("preserves redaction when sensitive fields are absent from the RPC response", () => {
    const result = mapEducationWorkspace({
      admissions: [{ id: "application-1", application_number: "APP-000001", status: "submitted" }],
      students: [{ id: "student-1", student_number: "STU-000001", status: "active" }],
    });

    expect(result.admissions[0]).toMatchObject({
      applicant_first_name: null,
      applicant_last_name: null,
      guardian_name: null,
      guardian_email: null,
    });
    expect(result.students[0]).toMatchObject({ first_name: null, last_name: null });
  });
});
