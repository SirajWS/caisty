import type { TopProductRow } from "../../lib/reports/types";

export function TopProducts({
  products,
  loading,
  title,
  emptyLabel,
  emptyHint,
  rankingHint,
  columns,
  compact,
}: {
  products: TopProductRow[];
  loading: boolean;
  title: string;
  emptyLabel: string;
  emptyHint?: string;
  rankingHint?: string;
  compact?: boolean;
  columns: {
    rank: string;
    product: string;
    sku?: string;
    originalQuantity: string;
    refundedQuantity: string;
    adjustedQuantity: string;
    originalRevenue: string;
    refundedRevenue: string;
    adjustedRevenue: string;
    share: string;
  };
}) {
  const isEmpty = !loading && products.length === 0;
  const colSpan = compact ? 8 : 9;

  return (
    <section className="dashboard-panel dashboard-panel--wide">
      <h2 className="dashboard-panel-title">{title}</h2>
      {rankingHint ? <p className="reports-section-hint">{rankingHint}</p> : null}
      <div className="reports-table-wrap">
        <table className="portal-table reports-table">
          <thead>
            <tr>
              <th className="reports-col-rank">{columns.rank}</th>
              <th>{columns.product}</th>
              {compact ? null : <th>{columns.sku}</th>}
              <th>{columns.originalQuantity}</th>
              <th>{columns.refundedQuantity}</th>
              <th>{columns.adjustedQuantity}</th>
              <th>{columns.originalRevenue}</th>
              <th>{columns.refundedRevenue}</th>
              <th>{columns.adjustedRevenue}</th>
              <th>{columns.share}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={colSpan} className="reports-table-empty">
                  …
                </td>
              </tr>
            ) : isEmpty ? (
              <tr>
                <td colSpan={colSpan} className="reports-table-empty">
                  <span className="reports-table-empty-primary">{emptyLabel}</span>
                  {emptyHint ? (
                    <span className="reports-table-empty-secondary">{emptyHint}</span>
                  ) : null}
                </td>
              </tr>
            ) : (
              products.map((row) => (
                <tr key={row.id}>
                  <td className="reports-col-rank tabular-nums">{row.rank}</td>
                  <td>
                    {row.name}
                    {row.identityHint ? (
                      <span className="reports-section-hint"> {row.identityHint}</span>
                    ) : null}
                  </td>
                  {compact ? null : (
                    <td className="tabular-nums">{row.sku ?? "—"}</td>
                  )}
                  <td className="tabular-nums">{row.originalQuantity}</td>
                  <td className="tabular-nums">{row.refundedQuantity}</td>
                  <td className="tabular-nums">{row.adjustedQuantity}</td>
                  <td className="tabular-nums">{row.originalRevenue}</td>
                  <td className="tabular-nums">{row.refundedRevenue}</td>
                  <td className="tabular-nums">{row.adjustedRevenue}</td>
                  <td className="tabular-nums">{row.share}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
