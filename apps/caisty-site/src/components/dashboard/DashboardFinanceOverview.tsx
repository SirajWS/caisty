import type { FinanceMetricCard } from "../../lib/dashboard/types";

export function DashboardFinanceOverview({
  revenueTitle,
  activityTitle,
  revenue,
  activity,
  notes,
}: {
  revenueTitle: string;
  activityTitle: string;
  revenue: FinanceMetricCard[];
  activity: FinanceMetricCard[];
  notes: string[];
}) {
  return (
    <div className="dashboard-finance-split">
      <section className="dashboard-panel">
        <h2 className="dashboard-panel-title">{revenueTitle}</h2>
        <div className="dashboard-finance-metrics">
          {revenue.map((card) => (
            <div key={card.id} className="dashboard-finance-metric">
              <span className="reports-stat-label">{card.label}</span>
              <span className="reports-stat-value tabular-nums">{card.value}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="dashboard-panel">
        <h2 className="dashboard-panel-title">{activityTitle}</h2>
        <div className="dashboard-finance-metrics">
          {activity.map((card) => (
            <div key={card.id} className="dashboard-finance-metric">
              <span className="reports-stat-label">{card.label}</span>
              <span className="reports-stat-value tabular-nums">{card.value}</span>
            </div>
          ))}
        </div>
        {notes.map((note) => (
          <p key={note} className="reports-section-hint">
            {note}
          </p>
        ))}
      </section>
    </div>
  );
}
