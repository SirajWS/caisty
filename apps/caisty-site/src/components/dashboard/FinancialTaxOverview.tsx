import type { FinancialTaxRow } from "../../lib/dashboard/types";

export function FinancialTaxOverview({
  title,
  columns,
  rows,
  hint,
  footnote,
  incomplete,
}: {
  title: string;
  columns: { original: string; refunded: string; adjusted: string };
  rows: FinancialTaxRow[];
  hint?: string;
  footnote?: string;
  incomplete?: string;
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
              <tr key={row.id}>
                <td>{row.label}</td>
                <td className="tabular-nums">{row.original}</td>
                <td className="tabular-nums">{row.refunded}</td>
                <td className="tabular-nums">{row.adjusted}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {incomplete ? (
        <p className="reports-section-hint" role="status">
          {incomplete}
        </p>
      ) : null}
      {hint ? <p className="reports-section-hint">{hint}</p> : null}
      {footnote ? <p className="reports-section-hint">{footnote}</p> : null}
    </section>
  );
}
