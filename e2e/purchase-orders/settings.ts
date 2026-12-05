export const getOrganisationConfig = async ({
  data,
}: {
  data: { companyId: string; category: string };
}) => {
  const fourWay = new URLSearchParams(location.search).get("fourway") === "on";
  return {
    category: data.category,
    document: {
      requisitions_enabled: true,
      three_way_matching: fourWay,
      four_way_matching: fourWay,
    },
    version: 1,
    updated_at: "2026-12-04T00:00:00.000Z",
  };
};
