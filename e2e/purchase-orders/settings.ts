export const getOrganisationConfig = async ({
  data,
}: {
  data: { companyId: string; category: string };
}) => ({
  category: data.category,
  document: { requisitions_enabled: true, three_way_matching: false },
  version: 1,
  updated_at: "2026-12-04T00:00:00.000Z",
});
