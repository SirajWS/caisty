import type { PosPaymentBreakdownRow } from "../../lib/dashboard/types";
import type { PosHubTone } from "../../lib/posHub/types";

function toneClass(tone: PosHubTone): string {
  if (tone === "ok") return "dashboard-icon--ok";
  if (tone === "attention") return "dashboard-icon--attention";
  return "dashboard-text-muted";
}

export function PosPaymentOverview({
  title,
  columns,
  rows,
  hint,
  footnotes,
}: {
  title: string;
  columns: { original: string; refunded: string; adjusted: string };
  rows: PosPaymentBreakdownRow[];
  hint?: string;
  footnotes?: string[];
}) {
  return (
    <section className="dashboard-panel">
      <h2 className="dashboard-panel-title">{title}</h2>
      <div className="orders-table-wrap">
        <table className="portal-table finance-breakdown-table">
          <thead>
            <tr>
              <th />
              <th>{columns.original}</th>
              <th>{columns.refunded}</th>
              <th>{columns.adjusted}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className={row.isTotal ? "finance-breakdown-total" : undefined}
              >
                <td>{row.label}</td>
                <td className="tabular-nums">{row.original}</td>
                <td className="tabular-nums">{row.refunded}</td>
                <td className={`tabular-nums ${toneClass(row.tone)}`}>{row.adjusted}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hint ? <p className="reports-section-hint">{hint}</p> : null}
      {footnotes?.map((note) => (
        <p key={note} className="reports-section-hint">
          {note}
        </p>
      ))}
    </section>
  );
}
