// CLOUD.01 — used and available register seats on Plans & Billing (read-only).
import { Layers } from "lucide-react";
import { Link } from "react-router-dom";
import type { RegisterSeatsView } from "../../lib/billing/registerSeats";

export type RegisterSeatsLabels = {
  title: string;
  used: string;
  available: string;
  full: string;
  none: string;
  unavailable: string;
  shared: string;
  manage: string;
};

export function RegisterSeatsCard({ seats, labels }: { seats: RegisterSeatsView; labels: RegisterSeatsLabels }) {
  if (seats.state === "loading") {
    return (
      <section className="devices-seat-summary dashboard-panel" aria-busy="true" data-testid="billing-register-seats">
        <div className="devices-seat-icon" aria-hidden>
          <Layers size={20} />
        </div>
        <div className="devices-seat-body">
          <span className="devices-seat-plan">{labels.title}</span>
        </div>
      </section>
    );
  }

  let usedText = "";
  let availableText: string | null = null;
  if (seats.state === "error") usedText = labels.unavailable;
  else if (seats.state === "no_plan") usedText = labels.none;
  else if (seats.state === "unlimited") usedText = labels.used.replace("{{used}}", String(seats.used)).replace("{{max}}", "∞");
  else {
    usedText = labels.used.replace("{{used}}", String(seats.used)).replace("{{max}}", String(seats.max));
    availableText = seats.available > 0 ? labels.available.replace("{{count}}", String(seats.available)) : labels.full;
  }

  return (
    <section className="devices-seat-summary dashboard-panel" data-testid="billing-register-seats">
      <div className="devices-seat-icon" aria-hidden>
        <Layers size={20} />
      </div>
      <div className="devices-seat-body">
        <div className="devices-seat-head">
          <span className="devices-seat-plan">{labels.title}</span>
          {availableText ? (
            <span className="devices-seat-available" data-testid="billing-register-seats-available">
              {availableText}
            </span>
          ) : null}
        </div>
        <p className="devices-seat-used" data-testid="billing-register-seats-used">
          {usedText}
        </p>
        {seats.state === "limited" ? (
          <div
            className="devices-seat-progress"
            role="progressbar"
            aria-label={labels.title}
            aria-valuenow={seats.used}
            aria-valuemin={0}
            aria-valuemax={seats.max}
          >
            <span
              className={`devices-seat-progress-fill${seats.overLimit ? " devices-seat-progress-fill--over" : ""}`}
              style={{ width: `${seats.percent}%` }}
            />
          </div>
        ) : null}
        <p className="dashboard-muted m-0 mt-2 text-xs">
          {labels.shared}{" "}
          <Link to="/portal/devices" className="font-semibold text-orange-600 hover:underline">
            {labels.manage}
          </Link>
        </p>
      </div>
    </section>
  );
}
