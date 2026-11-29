import { Link } from "@tanstack/react-router";
import { GroupedModuleSubnav } from "@/components/common/GroupedModuleSubnav";
import { groupedModuleSectionClassName } from "@/lib/navigation/grouped-module-nav";
import { useCan } from "@/hooks/use-can";
import { EDUCATION_SECTIONS, type EducationSectionKey } from "@/lib/education/sections";

export function EducationSubnav({ current }: { current: EducationSectionKey }) {
  const { can } = useCan();
  const visible = EDUCATION_SECTIONS.filter(
    (section) => can("education.view") && can(section.permission),
  );
  return (
    <GroupedModuleSubnav
      label="School & Education"
      groups={[{ key: "education", label: "Education operations" }]}
      sections={visible}
      current={current}
      renderSection={(section, active) => {
        const className = groupedModuleSectionClassName(active);
        return (
          <Link
            to="/education"
            search={{ section: section.key }}
            className={className}
            aria-current={active ? "page" : undefined}
          >
            {section.label}
          </Link>
        );
      }}
    />
  );
}
