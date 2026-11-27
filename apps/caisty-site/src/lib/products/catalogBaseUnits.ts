/** Same identifiers as Caisty POS `BASE_UNITS`. Labels are supplied by Portal i18n. */
export const PORTAL_BASE_UNIT_IDS = [
  "piece",
  "gram",
  "kilogram",
  "milliliter",
  "liter",
  "meter",
  "square_meter",
  "hour",
] as const;

export type PortalBaseUnitId = (typeof PORTAL_BASE_UNIT_IDS)[number];
