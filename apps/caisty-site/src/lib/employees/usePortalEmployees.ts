import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchPortalDeviceManagement,
  type PortalDeviceManagementDevice,
} from "../devices/portalDeviceApi";
import {
  listEmployeeDevices,
  listPortalEmployees,
  type EmployeeDeviceAssignment,
  type PortalEmployee,
} from "./portalEmployeeApi";

export type UsePortalEmployeesResult = {
  employees: PortalEmployee[];
  devices: PortalDeviceManagementDevice[];
  /** undefined = not loaded / failed for that employee. */
  assignments: Record<string, EmployeeDeviceAssignment[] | undefined>;
  loading: boolean;
  refreshing: boolean;
  error: unknown;
  devicesError: unknown;
  reload: () => Promise<void>;
};

/** EMP.PORTAL.1b — employees, the org's devices and each employee's assignments. */
export function usePortalEmployees(): UsePortalEmployeesResult {
  const [employees, setEmployees] = useState<PortalEmployee[]>([]);
  const [devices, setDevices] = useState<PortalDeviceManagementDevice[]>([]);
  const [assignments, setAssignments] = useState<Record<string, EmployeeDeviceAssignment[] | undefined>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [devicesError, setDevicesError] = useState<unknown>(null);
  const run = useRef(0);
  const loadedOnce = useRef(false);

  const reload = useCallback(async () => {
    const current = ++run.current;
    const alive = () => current === run.current;
    if (loadedOnce.current) setRefreshing(true);
    setError(null);
    try {
      const [list, deviceResult] = await Promise.all([
        listPortalEmployees(),
        fetchPortalDeviceManagement().then(
          (r) => ({ ok: true as const, devices: r.devices }),
          (err: unknown) => ({ ok: false as const, err }),
        ),
      ]);
      const pairs = await Promise.all(
        list.map(async (e) => {
          try {
            return [e.id, await listEmployeeDevices(e.id)] as const;
          } catch {
            return [e.id, undefined] as const;
          }
        }),
      );
      if (!alive()) return;
      setEmployees(list);
      setDevices(deviceResult.ok ? deviceResult.devices : []);
      setDevicesError(deviceResult.ok ? null : deviceResult.err);
      setAssignments(Object.fromEntries(pairs));
      loadedOnce.current = true;
    } catch (err) {
      if (alive()) setError(err);
    } finally {
      if (alive()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { employees, devices, assignments, loading, refreshing, error, devicesError, reload };
}
