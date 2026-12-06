import { ModuleSubnav } from "@/components/common/ModuleSubnav";
import { PURCHASES_SECTIONS } from "@/lib/document-sections";
import { useActiveCompany } from "@/hooks/use-active-company";
import { getOrganisationConfig } from "@/lib/settings/settings-centre.functions";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
export function PurchasesSubnav() {
  const { company } = useActiveCompany();
  const getConfig = useServerFn(getOrganisationConfig);
  const config = useQuery({
    queryKey: ["organisation-config", company?.id, "purchases"],
    queryFn: () => getConfig({ data: { companyId: company!.id, category: "purchases" } }),
    enabled: Boolean(company?.id),
  });
  const requisitionsEnabled = config.data?.document["requisitions_enabled"] === true;
  return (
    <ModuleSubnav
      label="Purchases"
      items={
        requisitionsEnabled
          ? PURCHASES_SECTIONS
          : PURCHASES_SECTIONS.filter((item) => item.to !== "/purchases/requisitions")
      }
      settings={{ to: "/purchases/settings" }}
    />
  );
}
