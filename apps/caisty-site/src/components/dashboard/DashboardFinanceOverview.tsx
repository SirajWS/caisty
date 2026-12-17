import type { FinanceMetricCard } from "../../lib/dashboard/types";
import { useLanguage } from "../../lib/LanguageContext";
import { uiCopy } from "../../lib/uiCopy";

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
  const { language } = useLanguage();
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
        {notes.length ? (
          <details className="dashboard-info-details">
            <summary>{uiCopy("howCalculated", language)}</summary>
            {notes.map((note) => (
              <p key={note} className="reports-section-hint">
                {note}
              </p>
            ))}
          </details>
        ) : null}
      </section>
    </div>
  );
}
