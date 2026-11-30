import { describe, expect, it } from "vitest";
import type { EducationStudentProfile } from "./types";
import { educationTranscriptFilename, educationTranscriptToCsv } from "./transcript-export";

const profile: EducationStudentProfile = {
  student: {
    id: "student-id",
    student_number: "ST-104",
    first_name: '=HYPERLINK("bad")',
    last_name: "Student",
    preferred_name: null,
    date_of_birth: null,
    status: "active",
    campus_id: "campus-id",
    campus_name: "North",
    admission: null,
  },
  access: { attendance: false, exams: true, fees: false },
  guardians: [],
  siblings: [],
  enrolments: [],
  attendance: [],
  results: [
    {
      assessment_id: "assessment-id",
      assessment: "Term 1, Mathematics",
      category: "exam",
      scheduled_on: "2026-11-20",
      max_marks: 100,
      passing_marks: 40,
      result_status: "graded",
      marks: 85,
      grade_code: "A",
      grade_point: 4,
      is_passing: true,
      subject: "Mathematics",
      academic_year: "2026-2027",
    },
  ],
  invoices: [],
  lifecycle: [],
};

describe("education transcript export", () => {
  it("exports only the published-results projection with spreadsheet-safe values", () => {
    const csv = educationTranscriptToCsv(profile, "Demo School");
    expect(csv).toContain("Published assessment snapshots");
    expect(csv).toContain("Student number");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('"2026-11-20","Term 1, Mathematics","Mathematics"');
    expect(csv).toContain('"85","100","40","A","4","Yes"');
    expect(csv).not.toContain("guardian");
    expect(csv).not.toContain("date_of_birth");
  });

  it("sanitizes student numbers in downloaded filenames", () => {
    expect(educationTranscriptFilename("ST/104\\..")).toBe("student-transcript-st-104.csv");
    expect(educationTranscriptFilename("!!!")).toBe("student-transcript-student.csv");
  });
});
