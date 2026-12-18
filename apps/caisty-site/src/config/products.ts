/**
 * CLOUD.01 — central product catalog for the public website.
 *
 * Product structure (Core 1.0.0, owner decision):
 * - Caisty POS Desktop and Caisty Web are two platforms of the same cash register
 *   product and share one register licence allowance.
 * - Caisty Business is included with every POS plan.
 * - Caisty Admin is internal and never shown to customers.
 * - Caisty Vision and Fiscal Pack Germany are future products: informational only,
 *   never purchasable, no prices.
 *
 * Caisty Web availability follows the existing launch flag (VITE_POS_WEB_ENABLED,
 * config/posConfig.ts). Nothing here enables production access.
 */
import { getPosReleaseConfig } from "./posConfig";
import {
  BUSINESS_LANDING_PATH,
  POS_LANDING_PATH,
  VISION_LANDING_PATH,
  WEB_LANDING_PATH,
} from "./marketingRoutes";

export type ProductId = "posDesktop" | "web" | "business" | "vision";

export type ProductAvailability = "available" | "preparing" | "soon";

export type CatalogProduct = {
  id: ProductId;
  /** Brand name — never translated. */
  name: string;
  path: string;
  availability: ProductAvailability;
};

export const PRODUCT_NAMES: Record<ProductId, string> = {
  posDesktop: "Caisty POS Desktop",
  web: "Caisty Web",
  business: "Caisty Business",
  vision: "Caisty Vision",
};

/** Future add-on shown with a Coming Soon badge only. */
export const FISCAL_PACK_GERMANY_NAME = "Fiscal Pack Germany";

export function isCaistyWebLaunched(): boolean {
  return getPosReleaseConfig().web.enabled;
}

export function productCatalog(): CatalogProduct[] {
  return [
    { id: "posDesktop", name: PRODUCT_NAMES.posDesktop, path: POS_LANDING_PATH, availability: "available" },
    {
      id: "web",
      name: PRODUCT_NAMES.web,
      path: WEB_LANDING_PATH,
      availability: isCaistyWebLaunched() ? "available" : "preparing",
    },
    { id: "business", name: PRODUCT_NAMES.business, path: BUSINESS_LANDING_PATH, availability: "available" },
    { id: "vision", name: PRODUCT_NAMES.vision, path: VISION_LANDING_PATH, availability: "soon" },
  ];
}
