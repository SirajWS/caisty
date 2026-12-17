/**
 * Portal origin used for portal OAuth redirects (Google login).
 *
 * `configured` is ENV.PORTAL_BASE_URL, already defaulted and validated in
 * config/env.ts (dev default http://localhost:5173, production https://www.caisty.com).
 * A configured portal is respected in every environment so isolated QA profiles
 * (e.g. http://127.0.0.1:5275) never redirect to a stale local dev server.
 * A value that points at the admin app is never used.
 */
export function resolveOAuthPortalBaseUrl(configured: string, nodeEnv: string | undefined): string {
  const url = String(configured || "").trim().replace(/\/+$/, "");
  const fallback = nodeEnv === "production" ? "https://www.caisty.com" : "http://localhost:5173";
  if (!url) return fallback;
  if (url.includes("5175") || url.includes("admin")) return fallback;
  return url;
}
