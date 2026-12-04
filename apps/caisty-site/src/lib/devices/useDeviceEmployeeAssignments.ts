import { useEffect, useRef, useState } from "react";

import {
  buildAssignedEmployees,
  classifyAssignmentError,
  fetchDeviceAssignments,
  fetchPortalEmployeeSummaries,
  type AssignmentAccess,
  type DeviceAssignmentState,
  type PortalEmployeeSummary,
} from "./deviceEmployeeAssignments";

export type UseDeviceEmployeeAssignmentsResult = {
  access: AssignmentAccess | "loading";
  byDevice: Record<string, DeviceAssignmentState>;
};

/**
 * EMP.PORTAL.1a — loads assigned employees for the given devices.
 * Re-runs when the device id set changes (e.g. after an approve/release action).
 */
export function useDeviceEmployeeAssignments(
  deviceIds: string[],
  enabled: boolean,
): UseDeviceEmployeeAssignmentsResult {
  const key = enabled ? [...deviceIds].sort().join(",") : "";
  const [state, setState] = useState<UseDeviceEmployeeAssignmentsResult>({
    access: "loading",
    byDevice: {},
  });
  const run = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const ids = key ? key.split(",") : [];
    const current = ++run.current;
    const alive = () => current === run.current;

    setState({
      access: "loading",
      byDevice: Object.fromEntries(ids.map((id) => [id, { status: "loading" } as DeviceAssignmentState])),
    });

    void (async () => {
      let employees: PortalEmployeeSummary[];
      try {
        employees = await fetchPortalEmployeeSummaries();
      } catch (err) {
        if (alive()) setState({ access: classifyAssignmentError(err), byDevice: {} });
        return;
      }
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const rows = await fetchDeviceAssignments(id);
            return [id, { status: "ready", employees: buildAssignedEmployees(rows, employees) }] as const;
          } catch (err) {
            return [id, { status: "error" }, classifyAssignmentError(err)] as const;
          }
        }),
      );
      if (!alive()) return;
      // An owner-only / unavailable answer on any device applies to the whole view.
      const global = results.find((r) => r[2] === "owner_only" || r[2] === "unavailable")?.[2];
      setState({
        access: global ?? "ok",
        byDevice: global
          ? {}
          : Object.fromEntries(results.map((r) => [r[0], r[1] as DeviceAssignmentState])),
      });
    })();
  }, [key, enabled]);

  return state;
}
