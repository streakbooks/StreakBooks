import { describe, expect, it } from "vitest";
import {
  EDUCATION_SECTIONS,
  educationStaffWorkflowAccess,
  isEducationSectionKey,
} from "./sections";
import {
  mapEducationAcademicCatalogue,
  mapEducationAttendanceRegister,
  mapEducationExamsWorkspace,
  mapEducationTimetable,
  mapEducationWorkspace,
} from "./types";

describe("Education module contract", () => {
  it("has a unique overview and only registered section keys", () => {
    const keys = EDUCATION_SECTIONS.map((section) => section.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(EDUCATION_SECTIONS[0]).toMatchObject({
      key: "overview",
      path: "/education",
      exact: true,
    });
    expect(isEducationSectionKey("admissions")).toBe(true);
    expect(isEducationSectionKey("medical-records")).toBe(false);
  });

  it("shows staff attendance and leave links only for permissions accepted by HR", () => {
    const access = (...granted: string[]) =>
      educationStaffWorkflowAccess((permission) => granted.includes(permission));

    expect(access("payroll.view")).toEqual({ attendance: false, leave: false });
    expect(access("hr.attendance.manage")).toEqual({ attendance: true, leave: false });
    expect(access("hr.leave.approve")).toEqual({ attendance: false, leave: true });
    expect(access("hr.self_service")).toEqual({ attendance: true, leave: true });
    expect(access("hr.view")).toEqual({ attendance: true, leave: true });
  });

  it("maps missing or malformed data to safe empty states and hides unreadable counts", () => {
    expect(mapEducationWorkspace(null)).toMatchObject({
      settings: null,
      campuses: [],
      admissions: [],
      students: [],
      academic_terms: [],
      guardians: [],
      metrics: { applications: null, students: null, active_enrolments: null },
    });
    expect(
      mapEducationWorkspace({
        admissions: [{ id: "admission-1" }],
        academic_terms: [
          {
            id: "term-1",
            academic_year_id: "year-1",
            term_number: 1,
            code: "T1",
            name: "Term 1",
            starts_on: "2026-08-01",
            ends_on: "2026-10-15",
            status: "draft",
          },
        ],
        guardians: [
          {
            student_id: "student-1",
            guardian_id: "guardian-1",
            full_name: "Primary Guardian",
            email: "guardian@example.test",
            phone: null,
            relationship: "guardian",
            is_primary: true,
          },
        ],
        metrics: { applications: "8", students: -1 },
      }),
    ).toMatchObject({
      admissions: [{ id: "admission-1" }],
      academic_terms: [{ id: "term-1", term_number: 1 }],
      guardians: [{ student_id: "student-1", is_primary: true }],
      metrics: { applications: 8, students: null, active_enrolments: null },
    });
  });

  it("maps grade scales and exam rosters to safe typed defaults", () => {
    expect(mapEducationExamsWorkspace(null)).toEqual({ scales: [], assessments: [] });
    expect(
      mapEducationExamsWorkspace({
        scales: [
          { id: "scale-1", bands: [{ code: "A", minimum_percent: "90", grade_point: "4" }] },
        ],
        assessments: [
          {
            id: "exam-1",
            status: "published",
            roster: [{ enrolment_id: "enrol-1", marks: "85", grade_code: "B" }],
          },
        ],
      }),
    ).toMatchObject({
      scales: [{ id: "scale-1", bands: [{ code: "A", minimum_percent: 90, grade_point: 4 }] }],
      assessments: [
        {
          id: "exam-1",
          status: "published",
          roster: [{ enrolment_id: "enrol-1", marks: 85, grade_code: "B" }],
        },
      ],
    });
  });

  it("maps the academic catalogue to isolated empty collections when data is missing", () => {
    expect(mapEducationAcademicCatalogue(null)).toEqual({
      class_sections: [],
      subjects: [],
      class_subjects: [],
      teachers: [],
    });
    expect(
      mapEducationAcademicCatalogue({
        class_sections: [{ id: "class-1", code: "G1-A" }],
        subjects: [{ id: "subject-1", code: "MATH" }],
        class_subjects: [{ id: "assignment-1", weekly_periods: 4, teacher_name: null }],
        teachers: [{ id: "teacher-1", first_name: "Tara", last_name: "Shah" }],
      }),
    ).toMatchObject({
      class_sections: [{ id: "class-1" }],
      subjects: [{ id: "subject-1" }],
      class_subjects: [{ id: "assignment-1", weekly_periods: 4, teacher_name: null }],
      teachers: [{ id: "teacher-1", first_name: "Tara" }],
    });
  });

  it("maps classroom and weekly timetable resources", () => {
    expect(mapEducationTimetable(null)).toEqual({ classrooms: [], slots: [] });
    expect(
      mapEducationTimetable({
        classrooms: [{ id: "room-1", code: "R101", capacity: 24 }],
        slots: [
          {
            id: "slot-1",
            class_name: "Grade 1",
            subject_name: "Mathematics",
            teacher_name: null,
            classroom_name: "Room 101",
            day_of_week: 1,
            starts_at: "08:00:00",
            ends_at: "08:45:00",
          },
        ],
      }),
    ).toMatchObject({
      classrooms: [{ id: "room-1", capacity: 24 }],
      slots: [{ id: "slot-1", day_of_week: 1, teacher_name: null }],
    });
  });

  it("maps an attendance register with only known statuses and safe defaults", () => {
    expect(mapEducationAttendanceRegister(null)).toMatchObject({
      can_submit: false,
      session_id: null,
      roster: [],
      summary: {},
    });
    expect(
      mapEducationAttendanceRegister({
        class_section_id: "class-1",
        can_submit: true,
        summary: { present: "1", absent: -1 },
        roster: [
          { enrolment_id: "enrol-1", first_name: "Asha", status: "present" },
          { enrolment_id: "enrol-2", first_name: "Neel", status: "unknown" },
        ],
      }),
    ).toMatchObject({
      class_section_id: "class-1",
      can_submit: true,
      summary: { present: 1 },
      roster: [
        { enrolment_id: "enrol-1", status: "present" },
        { enrolment_id: "enrol-2", status: null },
      ],
    });
  });
});
