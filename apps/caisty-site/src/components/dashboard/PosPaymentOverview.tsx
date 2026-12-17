import type { PosPaymentBreakdownRow } from "../../lib/dashboard/types";
import type { PosHubTone } from "../../lib/posHub/types";
import { useLanguage } from "../../lib/LanguageContext";
import { uiCopy } from "../../lib/uiCopy";

const SHARE_TONES: Record<string, string> = {
  cash: "var(--color-brand-600, #d94312)",
  card: "var(--share-card, #3f3f46)",
  voucher: "#a1a1aa",
  other: "#d4d4d8",
  unallocated: "#e4e4e7",
};

/** Real adjusted amounts only; percentages are shares of the positive sum. */
function PaymentShareBar({ rows, label }: { rows: PosPaymentBreakdownRow[]; label: string }) {
  const parts = rows.filter((r) => !r.isTotal && typeof r.adjustedMinor === "number" && r.adjustedMinor > 0);
  const sum = parts.reduce((s, r) => s + (r.adjustedMinor as number), 0);
  if (!parts.length || sum <= 0) return null;
  return (
    <div className="dashboard-share" data-testid="dashboard-payment-share">
      <p className="dashboard-share__label">{label}</p>
      <div className="dashboard-share__bar" role="img" aria-label={parts.map((r) => `${r.label} ${r.adjusted}`).join(", ")}>
        {parts.map((r) => (
          <span
            key={r.id}
            style={{ width: `${((r.adjustedMinor as number) / sum) * 100}%`, background: SHARE_TONES[r.id] || "#a1a1aa" }}
          />
        ))}
      </div>
      <ul className="dashboard-share__legend">
        {parts.map((r) => (
          <li key={r.id}>
            <span className="dashboard-share__dot" style={{ background: SHARE_TONES[r.id] || "#a1a1aa" }} aria-hidden />
            <span>{r.label}</span>
            <strong className="tabular-nums">{Math.round(((r.adjustedMinor as number) / sum) * 100)} %</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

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
  const { language } = useLanguage();
  return (
    <section className="dashboard-panel">
      <h2 className="dashboard-panel-title">{title}</h2>
      <PaymentShareBar rows={rows} label={uiCopy("paymentShare", language)} />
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
      {footnotes?.length ? (
        <details className="dashboard-info-details">
          <summary>{uiCopy("notes", language)}</summary>
          {footnotes.map((note) => (
            <p key={note} className="reports-section-hint">
              {note}
            </p>
          ))}
        </details>
      ) : null}
    </section>
  );
}
