import type { Permission } from "@/lib/permissions";

export const EDUCATION_BASE = "/education" as const;

export const EDUCATION_SECTIONS = [
  {
    key: "overview",
    label: "Overview",
    path: EDUCATION_BASE,
    group: "education",
    exact: true,
    permission: "education.view",
  },
  {
    key: "admissions",
    label: "Admissions",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.admissions.view",
  },
  {
    key: "students",
    label: "Students",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.students.view",
  },
  {
    key: "attendance",
    label: "Attendance",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.attendance.view",
  },
  {
    key: "exams",
    label: "Exams & Results",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.exams.view",
  },
  {
    key: "fees",
    label: "Fees & Billing",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.fees.view",
  },
  {
    key: "academics",
    label: "Academics",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.view",
  },
  {
    key: "settings",
    label: "Settings",
    path: EDUCATION_BASE,
    group: "education",
    permission: "education.settings.manage",
  },
] as const satisfies readonly {
  key: string;
  label: string;
  path: string;
  group: string;
  permission: Permission;
  exact?: boolean;
}[];

export type EducationSectionKey = (typeof EDUCATION_SECTIONS)[number]["key"];
export type EducationSearch = { section: EducationSectionKey };
const keys = new Set<string>(EDUCATION_SECTIONS.map(({ key }) => key));

export function educationStaffWorkflowAccess(can: (permission: Permission) => boolean) {
  return {
    attendance:
      can("hr.view") || can("hr.attendance.manage") || can("hr.self_service") || can("hr.manager"),
    leave:
      can("hr.view") ||
      can("hr.leave.manage") ||
      can("hr.leave.approve") ||
      can("hr.self_service") ||
      can("hr.manager"),
  };
}

export function isEducationSectionKey(value: string): value is EducationSectionKey {
  return keys.has(value);
}

export function educationSection(key: EducationSectionKey) {
  const section = EDUCATION_SECTIONS.find((item) => item.key === key);
  if (!section) throw new Error(`Unknown Education section: ${key}`);
  return section;
}

export function validateEducationSearch(search: Record<string, unknown>): EducationSearch {
  const section = search["section"];
  return {
    section: typeof section === "string" && isEducationSectionKey(section) ? section : "overview",
  };
}

export const EDUCATION_SUBNAV = EDUCATION_SECTIONS.map((section) => ({
  to: section.path,
  label: section.label,
  ...("exact" in section && section.exact ? { exact: true as const } : {}),
  search: { section: section.key },
}));
