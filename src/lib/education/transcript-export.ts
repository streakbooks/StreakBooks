import { toCsv } from "@/lib/reports/csv";
import type { EducationStudentProfile } from "./types";

export function educationTranscriptToCsv(
  profile: EducationStudentProfile,
  companyName: string,
): string {
  const { student, results } = profile;
  return toCsv(
    {
      company: companyName,
      report: "Student academic transcript",
      period: "All published results",
      currency: "Not applicable",
      basis: "Published assessment snapshots",
    },
    [
      "Student number",
      "Student name",
      "Academic year",
      "Assessment date",
      "Assessment",
      "Subject",
      "Result status",
      "Marks",
      "Maximum marks",
      "Passing marks",
      "Grade",
      "Grade point",
      "Passed",
    ],
    results.map((result) => [
      student.student_number,
      `${student.first_name} ${student.last_name}`,
      result.academic_year,
      result.scheduled_on,
      result.assessment,
      result.subject,
      result.result_status,
      result.marks,
      result.max_marks,
      result.passing_marks,
      result.grade_code,
      result.grade_point,
      result.is_passing == null ? "" : result.is_passing ? "Yes" : "No",
    ]),
  );
}

export function educationTranscriptFilename(studentNumber: string): string {
  const safeStudentNumber = studentNumber
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `student-transcript-${safeStudentNumber || "student"}.csv`;
}
