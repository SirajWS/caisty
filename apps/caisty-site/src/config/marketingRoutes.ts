/** Company homepage (root). Legacy `/company` redirects here. */
export const COMPANY_HOME = "/";

/** Caisty POS product marketing page (hero, #product, #pricing, …). */
export const POS_LANDING_PATH = "/caisty-pos";

/**
 * Caisty Staff coming-soon marketing page.
 * Public label is “Caisty Staff”; route id remains `/worktrack` for compatibility.
 */
export const STAFF_LANDING_PATH = "/worktrack";

/** UI.08 — public Caisty Business product page (marketing, no auth). */
export const BUSINESS_LANDING_PATH = "/caisty-business";

/** CLOUD.01 — product overview (all Caisty products and their status). */
export const PRODUCTS_PATH = "/products";

/** CLOUD.01 — Caisty Web (browser register, shares the POS licence). */
export const WEB_LANDING_PATH = "/caisty-web";

/** CLOUD.01B: Caisty Web is opened from Caisty Business → POS (login redirects back). */
export const WEB_ACCESS_PATH = "/portal/pos";

/** CLOUD.01 — Caisty Vision informational page (Coming Soon, not purchasable). */
export const VISION_LANDING_PATH = "/caisty-vision";

/** Public contact page. */
export const CONTACT_PATH = "/contact";

/** Legal document routes (footer). */
export const LEGAL_PATHS = {
  terms: "/legal/terms-and-conditions",
  privacy: "/legal/privacy-policy",
  cookie: "/legal/cookie-policy",
  eula: "/legal/eula",
  dpa: "/legal/dpa",
  subprocessors: "/legal/subprocessors",
  imprint: "/imprint",
} as const;
