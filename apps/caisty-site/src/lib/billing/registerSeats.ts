// CLOUD.01 — register seats for Plans & Billing.
//
// Numbers come from the Cloud (GET /portal/devices/management `summary`), the same
// authoritative source as Devices: active + blocked, non-archived devices occupy a
// seat; pending devices do not. Desktop and Web registers share the allowance.
import React from "react";
import {
  fetchPortalDeviceManagement,
  type PortalDeviceManagementSummary,
} from "../devices/portalDeviceApi";

export type RegisterSeatsView =
  | { state: "loading" }
  | { state: "error" }
  | { state: "no_plan"; used: number }
  | { state: "unlimited"; used: number }
  | { state: "limited"; used: number; max: number; available: number; percent: number; overLimit: boolean };

export function deriveRegisterSeats(summary: PortalDeviceManagementSummary | null | undefined): RegisterSeatsView {
  if (!summary) return { state: "error" };
  const used = Math.max(0, summary.usedSeats ?? 0);
  if (!summary.plan) return { state: "no_plan", used };
  if (summary.unlimitedDevices || summary.maxDevices == null) return { state: "unlimited", used };
  const max = Math.max(0, summary.maxDevices);
  const available = Math.max(0, max - used);
  const percent = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return { state: "limited", used, max, available, percent, overLimit: Boolean(summary.overLimit) || used > max };
}

export function useRegisterSeats(
  fetcher: typeof fetchPortalDeviceManagement = fetchPortalDeviceManagement,
): RegisterSeatsView {
  const [view, setView] = React.useState<RegisterSeatsView>({ state: "loading" });
  React.useEffect(() => {
    let cancelled = false;
    fetcher()
      .then((res) => {
        if (!cancelled) setView(deriveRegisterSeats(res?.summary));
      })
      .catch(() => {
        if (!cancelled) setView({ state: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [fetcher]);
  return view;
}
