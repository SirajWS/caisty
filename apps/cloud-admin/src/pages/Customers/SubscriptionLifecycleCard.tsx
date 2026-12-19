// WAVE2-A — read-only subscription lifecycle card (customer detail page).
import { useEffect, useState } from "react";

import { apiGet } from "../../lib/api";
import {
  adminLifecyclePath,
  lifecycleSalesSummary,
  lifecycleStateTone,
  LIFECYCLE_STATE_LABELS,
  type AdminLifecycleResponse,
} from "../../lib/adminSubscriptionLifecycle";
import { Card, DataTable, StatusPill } from "../../components/ui";

function fmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-GB"); // CLOUD.01: same format as the rest of Caisty Admin
}

export function SubscriptionLifecycleCard({ orgId }: { orgId: string | null | undefined }) {
  const [data, setData] = useState<AdminLifecycleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    apiGet<AdminLifecycleResponse>(adminLifecyclePath(orgId))
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setError("Subscription lifecycle could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  if (!orgId) return null;
  const e = data?.entitlement;

  return (
    <div style={{ marginBottom: 24 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
          <h2 className="admin-section-title">Subscription lifecycle</h2>
          {e ? <StatusPill tone={lifecycleStateTone(e)} label={LIFECYCLE_STATE_LABELS[e.state] ?? e.state} /> : null}
        </div>
        {error ? <div className="admin-error-banner">{error}</div> : null}
        {e ? (
          <>
            <p className="ds-muted" style={{ marginBottom: 12 }}>{lifecycleSalesSummary(e)}</p>
            {e.managed ? (
              <DataTable>
                <tbody>
                  <tr><td>Plan</td><td>{e.plan ?? "—"}</td></tr>
                  <tr><td>Device seats (plan)</td><td>{e.seatLimit ?? "—"}</td></tr>
                  <tr><td>Enforced</td><td>{e.enforced ? "Yes" : "No"}</td></tr>
                  <tr><td>Trial ends</td><td>{fmt(e.trialEndsAt)}</td></tr>
                  <tr><td>Current period ends</td><td>{fmt(e.currentPeriodEnd)}</td></tr>
                  <tr><td>Grace ends</td><td>{fmt(e.graceEndsAt)}</td></tr>
                  <tr><td>Access ends (cancellation)</td><td>{fmt(e.accessEndsAt)}</td></tr>
                  <tr><td>New sales possible until</td><td>{fmt(e.salesAllowedUntil)}</td></tr>
                  <tr><td>Revision</td><td>{e.revision}</td></tr>
                </tbody>
              </DataTable>
            ) : null}
            {data?.events && data.events.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                <DataTable>
                  <thead>
                    <tr>
                      <th>Rev.</th>
                      <th>Action</th>
                      <th>State</th>
                      <th>Source</th>
                      <th>Reason</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((ev) => (
                      <tr key={ev.revision}>
                        <td>{ev.revision}</td>
                        <td>{ev.action}</td>
                        <td>{ev.previousState ? `${ev.previousState} → ${ev.state}` : ev.state}</td>
                        <td>{ev.changeSource}</td>
                        <td>{ev.changeReason}</td>
                        <td>{fmt(ev.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
