import { createFileRoute } from "@tanstack/react-router";
import { lazy } from "react";

const sections = ["overview", "admissions", "students", "academics", "settings"] as const;
type Section = (typeof sections)[number];
const sectionKeys = new Set<string>(sections);

const EducationPage = lazy(() =>
  import("@/screens/education/workspace").then((module) => ({ default: module.EducationPage })),
);

export const Route = createFileRoute("/_authenticated/education/")({
  head: () => ({ meta: [{ title: "School & Education — StreakBooks" }] }),
  validateSearch: (search) => ({
    section:
      typeof search["section"] === "string" && sectionKeys.has(search["section"])
        ? (search["section"] as Section)
        : "overview",
  }),
  component: EducationOverviewRoute,
  staticData: {
    moduleId: "education",
    pageKind: "dashboard",
  },
});

function EducationOverviewRoute() {
  const { section } = Route.useSearch();
  return <EducationPage sectionKey={section} />;
}
