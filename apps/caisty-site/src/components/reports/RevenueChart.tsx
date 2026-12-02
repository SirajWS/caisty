import React from "react";
import { formatMinorUnits } from "../../lib/money/formatMinorUnits";
import type { RevenueChartState, RevenueSeriesPoint } from "../../lib/reports/types";

type HoverState = {
  index: number;
  point: RevenueSeriesPoint;
  x: number;
  y: number;
};

function axisTicks(maxMinor: number, minMinor: number): number[] {
  const span = Math.max(maxMinor - minMinor, 1);
  const rough = span / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const nice = Math.max(Math.ceil(rough / magnitude) * magnitude, 1);
  const ticks = [0];
  for (let value = nice; value <= maxMinor * 1.05; value += nice) ticks.push(value);
  for (let value = -nice; value >= minMinor * 1.05; value -= nice) ticks.push(value);
  return [...new Set(ticks)].sort((a, b) => a - b);
}

function shortenAxisLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function visibleXLabels(length: number, index: number): boolean {
  if (length <= 8) return true;
  if (length <= 16) return index % 2 === 0 || index === length - 1;
  if (length <= 31) return index % 3 === 0 || index === length - 1;
  return index % Math.ceil(length / 8) === 0 || index === length - 1;
}

function seriesValues(point: RevenueSeriesPoint) {
  const original = point.originalGrossMinor ?? 0;
  const refunded = point.refundedGrossMinor ?? 0;
  const adjusted = point.adjustedGrossMinor ?? point.revenueMinor;
  return { original, refunded, adjusted };
}

export function RevenueChart({
  title,
  chart,
  mutedPlaceholder,
}: {
  title: string;
  chart: RevenueChartState;
  mutedPlaceholder?: boolean;
}) {
  const hasData = chart.hasData && chart.series.length > 0;
  const [hover, setHover] = React.useState<HoverState | null>(null);
  const values = chart.series.flatMap((point) => {
    const row = seriesValues(point);
    return [row.original, row.refunded, row.adjusted];
  });
  const maxRevenue = Math.max(...values, 1);
  const minRevenue = Math.min(...values, 0);
  const span = Math.max(maxRevenue - minRevenue, 1);
  const ticks = axisTicks(maxRevenue, minRevenue);
  const zeroPct = ((0 - minRevenue) / span) * 100;

  const barHeight = (amount: number) =>
    amount === 0 ? 0 : Math.max((Math.abs(amount) / span) * 100, 3);

  return (
    <section className="dashboard-panel dashboard-panel--wide reports-chart-panel reports-revenue-hero">
      <div className="reports-chart-header">
        <div>
          <h2 className="dashboard-panel-title">{title}</h2>
          {hasData ? (
            <p className="reports-revenue-total tabular-nums">{chart.totalValue}</p>
          ) : null}
        </div>
        {hasData ? (
          <span className="reports-revenue-granularity">{chart.granularityLabel}</span>
        ) : null}
      </div>
      {hasData ? (
        <p className="reports-chart-legend" aria-hidden>
          <span className="reports-chart-legend-item reports-chart-legend-item--original">
            {chart.originalLabel}
          </span>
          <span className="reports-chart-legend-item reports-chart-legend-item--refunded">
            {chart.refundedLabel}
          </span>
          <span className="reports-chart-legend-item reports-chart-legend-item--adjusted">
            {chart.adjustedLabel}
          </span>
        </p>
      ) : null}

      <div
        className={`reports-revenue-chart ${mutedPlaceholder ? "reports-revenue-chart--muted" : ""}`}
        onMouseLeave={() => setHover(null)}
      >
        {hasData ? (
          <>
            <div className="reports-revenue-y-axis" aria-hidden>
              {[...ticks].reverse().map((tick) => (
                <span key={tick} className="reports-revenue-y-tick tabular-nums">
                  {shortenAxisLabel(
                    formatMinorUnits(tick, chart.currency, chart.locale),
                  )}
                </span>
              ))}
            </div>

            <div className="reports-revenue-plot">
              <div className="reports-revenue-grid" aria-hidden>
                {ticks.map((tick) => (
                  <div
                    key={tick}
                    className="reports-revenue-grid-line"
                    style={{ bottom: `${((tick - minRevenue) / span) * 100}%` }}
                  />
                ))}
              </div>

              <div
                className="reports-revenue-bars"
                role="img"
                aria-label={chart.ariaLabel}
              >
                {chart.series.map((point, index) => {
                  const row = seriesValues(point);
                  return (
                    <div
                      key={`${point.bucketStart}-${index}`}
                      className="reports-revenue-bar-col"
                      onMouseEnter={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        setHover({
                          index,
                          point,
                          x: rect.left + rect.width / 2,
                          y: rect.top,
                        });
                      }}
                    >
                      <div className="reports-revenue-bar-track reports-revenue-bar-track--split">
                        {(["original", "refunded", "adjusted"] as const).map((key) => {
                          const amount = row[key];
                          const height = barHeight(amount);
                          const below = amount < 0;
                          return (
                            <div
                              key={key}
                              className={`reports-revenue-bar-fill reports-revenue-bar-fill--${key} ${
                                amount === 0 ? "reports-revenue-bar-fill--empty" : ""
                              } ${below ? "reports-revenue-bar-fill--negative" : ""} ${
                                hover?.index === index ? "reports-revenue-bar-fill--active" : ""
                              }`}
                              style={
                                amount === 0
                                  ? { height: "3px", bottom: `${zeroPct}%` }
                                  : {
                                      height: `${height}%`,
                                      bottom: below
                                        ? `${zeroPct - height}%`
                                        : `${zeroPct}%`,
                                    }
                              }
                            />
                          );
                        })}
                      </div>
                      {visibleXLabels(chart.series.length, index) ? (
                        <span className="reports-revenue-bar-label">{point.label}</span>
                      ) : (
                        <span className="reports-revenue-bar-label reports-revenue-bar-label--spacer" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <p className="reports-chart-placeholder-text">{chart.placeholderMessage}</p>
        )}
      </div>

      {hover ? (
        <div
          className="reports-revenue-tooltip"
          style={{
            position: "fixed",
            left: Math.min(
              Math.max(hover.x - 80, 12),
              typeof window !== "undefined" ? window.innerWidth - 180 : hover.x,
            ),
            top: Math.max(hover.y - 96, 8),
          }}
          role="tooltip"
        >
          <strong>{hover.point.label}</strong>
          <span className="tabular-nums">
            {chart.originalLabel}:{" "}
            {formatMinorUnits(
              seriesValues(hover.point).original,
              chart.currency,
              chart.locale,
            )}
          </span>
          <span className="tabular-nums">
            {chart.refundedLabel}:{" "}
            {formatMinorUnits(
              seriesValues(hover.point).refunded,
              chart.currency,
              chart.locale,
            )}
          </span>
          <span className="tabular-nums">
            {chart.adjustedLabel}:{" "}
            {formatMinorUnits(
              seriesValues(hover.point).adjusted,
              chart.currency,
              chart.locale,
            )}
          </span>
          <span>
            {chart.ordersLabel}: {hover.point.ordersCount}
          </span>
        </div>
      ) : null}
    </section>
  );
}
