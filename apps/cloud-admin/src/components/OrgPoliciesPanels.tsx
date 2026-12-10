// WAVE2-B — organization panels on the Caisty Admin customer page (existing Card/Button/DataTable
// components only). The version policy is default OFF; a change needs a written reason and a confirm.
import { useCallback, useEffect, useState } from "react";

import { Button, Card, DataTable, DataTableRow, SectionHeader } from "./ui";
import {
  describePosVersionState,
  fetchPaymentCorrections,
  fetchPosVersionPolicy,
  formatCorrectionAmount,
  savePosVersionPolicy,
  validatePolicyReason,
  type PaymentCorrectionItem,
  type PosVersionPolicyView,
} from "../lib/adminOrgPolicies";

const fmt = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 19) + " UTC" : "—");

export function PosVersionPolicyPanel({ orgId }: { orgId: string }) {
  const [view, setView] = useState<PosVersionPolicyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setView(await fetchPosVersionPolicy(orgId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the policy");
    }
  }, [orgId]);
  useEffect(() => void load(), [load]);

  async function change(next: boolean) {
    if (!view) return;
    const problem = validatePolicyReason(reason);
    if (problem) return setError(problem);
    const q = next
      ? "Enforce the minimum POS version for this organization? Registers below the global minimum cannot start new sales (completed sales still sync)."
      : "Stop enforcing the minimum POS version for this organization?";
    if (!window.confirm(q)) return;
    setBusy(true);
    setError(null);
    try {
      await savePosVersionPolicy(orgId, {
        expectedRevision: view.policy.revision,
        minVersionEnforced: next,
        reason: reason.trim(),
      });
      setReason("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Change failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 24 }}>
      <SectionHeader title="Minimum POS version" />
      <Card>
        {error ? <div className="admin-error-banner">{error}</div> : null}
        {!view ? (
          <div>Loading…</div>
        ) : (
          <>
            <p>{describePosVersionState(view)}</p>
            <p className="ds-muted">
              Global minimum: {view.globalMinimumVersion ?? "not configured"} · revision {view.policy.revision}
            </p>
            <label style={{ display: "block", margin: "12px 0" }}>
              <span style={{ display: "block", fontWeight: 600, marginBottom: 4 }}>Reason (required, 10-500 characters)</span>
              <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: "100%" }} />
            </label>
            {view.policy.minVersionEnforced ? (
              <Button variant="danger" disabled={busy} onClick={() => void change(false)}>Stop enforcing</Button>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={() => void change(true)}>Enforce for this organization</Button>
            )}
            {view.events.length > 0 ? (
              <DataTable>
                <thead>
                  <tr>{["Revision", "Change", "Source", "Reason", "When"].map((h) => <th key={h}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {view.events.map((ev) => (
                    <DataTableRow key={ev.revision}>
                      <td>{ev.revision}</td>
                      <td>{ev.previousMinVersionEnforced ? "on" : "off"} → {ev.minVersionEnforced ? "on" : "off"}</td>
                      <td>{ev.changeSource}</td>
                      <td>{ev.changeReason}</td>
                      <td>{fmt(ev.updatedAt)}</td>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}

export function PaymentCorrectionsPanel({ orgId }: { orgId: string }) {
  const [items, setItems] = useState<PaymentCorrectionItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    fetchPaymentCorrections(orgId)
      .then((r) => !off && setItems(r.items))
      .catch((e) => !off && setError(e instanceof Error ? e.message : "Could not load corrections"));
    return () => {
      off = true;
    };
  }, [orgId]);

  return (
    <div style={{ marginBottom: 24 }}>
      <SectionHeader title="Payment method corrections (read-only)" />
      <Card>
        {error ? <div className="admin-error-banner">{error}</div> : null}
        {!items && !error ? <div>Loading…</div> : null}
        {items && items.length === 0 ? <div className="ds-muted">No corrections recorded.</div> : null}
        {items && items.length > 0 ? (
          <DataTable>
            <thead>
              <tr>
                {["Corrected", "From", "To", "Amount", "Reason", "By", "Payment"].map((h) => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <DataTableRow key={c.eventId}>
                  <td>{fmt(c.correctedAt ?? c.occurredAt)}</td>
                  <td>{c.previousMethod ?? "—"}</td>
                  <td>{c.newMethod ?? "—"}</td>
                  <td>{formatCorrectionAmount(c.amountMinor, c.currency)}</td>
                  <td>{c.reasonCode ?? "—"}</td>
                  <td>{c.actorName ?? c.actorType ?? "—"}</td>
                  <td><code title={c.paymentId ?? ""}>{(c.paymentId ?? "").slice(0, 8) || "—"}</code></td>
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
        ) : null}
      </Card>
    </div>
  );
}
