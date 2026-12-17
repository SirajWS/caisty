/**
 * Portal origin used for Stripe return URLs (checkout success/cancel, billing portal).
 *
 * FIX.02: development no longer forces http://localhost:5173. An explicit
 * VITE_PORTAL_BASE_URL wins; otherwise the portal's own origin is used, which
 * is localhost:5173 in the standard dev setup and the QA origin in isolated QA.
 */
export function resolvePortalReturnBase(configured: string | undefined, origin: string): string {
  const base = String(configured || "").trim() || String(origin || "").trim();
  return base.replace(/\/+$/, "");
}
