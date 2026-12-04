import type { ReactNode } from "react";
import type {
  AssignmentAccess,
  DeviceAssignmentState,
} from "../../lib/devices/deviceEmployeeAssignments";

export type DeviceAssignedEmployeesLabels = {
  title: string;
  loading: string;
  none: string;
  error: string;
  ownerOnly: string;
  unavailable: string;
  inactive: string;
  unknown: string;
  roles: Record<string, string>;
};

/** EMP.PORTAL.1a — read-only list of employees assigned to one device. */
export function DeviceAssignedEmployees({
  access,
  state,
  labels,
}: {
  access: AssignmentAccess | "loading";
  state: DeviceAssignmentState | undefined;
  labels: DeviceAssignedEmployeesLabels;
}) {
  let body: ReactNode;
  if (access === "owner_only") {
    body = <p className="devices-assigned-note">{labels.ownerOnly}</p>;
  } else if (access === "unavailable") {
    body = <p className="devices-assigned-note">{labels.unavailable}</p>;
  } else if (access === "error" || state?.status === "error") {
    body = (
      <p className="devices-assigned-note" role="alert">
        {labels.error}
      </p>
    );
  } else if (access === "loading" || !state || state.status === "loading") {
    body = (
      <p className="devices-assigned-note" aria-busy="true">
        {labels.loading}
      </p>
    );
  } else if (state.employees.length === 0) {
    body = <p className="devices-assigned-note">{labels.none}</p>;
  } else {
    body = (
      <ul className="devices-assigned-list">
        {state.employees.map((e) => (
          <li key={e.employeeId} className="devices-assigned-item">
            <span className="devices-assigned-name">
              <bdi>{e.displayName ?? labels.unknown}</bdi>
            </span>
            {e.role ? (
              <span className="devices-assigned-role">{labels.roles[e.role] ?? e.role}</span>
            ) : null}
            {!e.active ? (
              <span className="devices-assigned-inactive">{labels.inactive}</span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="devices-assigned" aria-label={labels.title}>
      <h3 className="devices-assigned-title">{labels.title}</h3>
      {body}
    </section>
  );
}
