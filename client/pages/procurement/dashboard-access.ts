export type CompanyPage = {
  data: { id: string }[];
  meta: { total: number; pageSize: number };
};

// Requesters and supplier managers can have different company grants.
export async function supplierCompanyAllowed(
  subjectId: string,
  load: (page: number, pageSize: number) => Promise<CompanyPage>,
) {
  if (!subjectId) return false;
  const pageSize = 100;
  for (let page = 1; ; page++) {
    const { data, meta } = await load(page, pageSize);
    if (data.some((company) => company.id === subjectId)) return true;
    if (!data.length || meta.pageSize < 1 || page * meta.pageSize >= meta.total)
      return false;
  }
}
