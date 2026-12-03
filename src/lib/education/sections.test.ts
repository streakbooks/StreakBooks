import { describe, expect, it } from "vitest";
import { EDUCATION_SECTIONS, isEducationSectionKey } from "./sections";
import { mapEducationWorkspace } from "./types";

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

  it("maps missing or malformed data to safe empty states and hides unreadable counts", () => {
    expect(mapEducationWorkspace(null)).toMatchObject({
      settings: null,
      campuses: [],
      admissions: [],
      students: [],
      metrics: { applications: null, students: null, active_enrolments: null },
    });
    expect(
      mapEducationWorkspace({
        admissions: [{ id: "admission-1" }],
        metrics: { applications: "8", students: -1 },
      }),
    ).toMatchObject({
      admissions: [{ id: "admission-1" }],
      metrics: { applications: 8, students: null, active_enrolments: null },
    });
  });
});
