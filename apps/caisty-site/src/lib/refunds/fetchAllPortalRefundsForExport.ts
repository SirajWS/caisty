import {
  fetchPortalRefunds,
  type PortalRefundsQuery,
  type PortalRefundsResponse,
} from "../portalApi";

/** Full filtered export — never silently truncates. */
export async function fetchAllPortalRefundsForExport(
  query: Omit<PortalRefundsQuery, "page" | "limit" | "offset" | "exportAll">,
): Promise<PortalRefundsResponse> {
  return fetchPortalRefunds({
    ...query,
    exportAll: true,
  });
}
