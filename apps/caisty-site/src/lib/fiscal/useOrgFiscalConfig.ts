// FISCAL.WORDING.1 — the organization's authoritative fiscal configuration for the
// receipt detail panels. Read-only (GET business profile). While loading or after a
// failed load the panels get `{ unavailable: true }`, so a fiscal-required
// organization is never shown the non-fiscal wording by mistake.
import { useEffect, useState } from "react";
import { fetchPortalBusiness, type PortalBusinessProfile } from "../portalApi";
import type { FiscalConfigInput } from "./fiscalStatusPresentation";

export function fiscalConfigFromBusiness(
  business: Pick<
    PortalBusinessProfile,
    "fiscalRequired" | "fiscalStatus" | "providerType" | "fiscalProvider"
  > | null | undefined,
): FiscalConfigInput {
  if (!business) return { unavailable: true };
  return {
    fiscalRequired: business.fiscalRequired === true,
    fiscalStatus: business.fiscalStatus ?? null,
    providerType: business.providerType ?? null,
    provider: business.fiscalProvider ?? null,
  };
}

export const UNAVAILABLE_FISCAL_CONFIG: FiscalConfigInput = Object.freeze({ unavailable: true });

export function useOrgFiscalConfig(
  load: () => Promise<PortalBusinessProfile> = fetchPortalBusiness,
): FiscalConfigInput {
  const [config, setConfig] = useState<FiscalConfigInput>(UNAVAILABLE_FISCAL_CONFIG);
  useEffect(() => {
    let cancelled = false;
    load()
      .then((business) => {
        if (!cancelled) setConfig(fiscalConfigFromBusiness(business));
      })
      .catch(() => {
        if (!cancelled) setConfig(UNAVAILABLE_FISCAL_CONFIG);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);
  return config;
}
