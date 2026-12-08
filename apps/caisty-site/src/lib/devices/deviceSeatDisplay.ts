// DEVICE.SEATS.DISPLAY.1 — seat numbers shown around device approval.
//
// The Cloud counts only active and blocked, non-archived devices as occupying a
// seat (cloud-api deviceSeatPolicy.ts); pending devices occupy none. Approving a
// pending device therefore raises the occupied count by exactly one. The approve
// endpoint returns the resulting numbers (`seatSummary`), which are authoritative
// once the action has completed; before it, the dialog shows the projection of the
// seat snapshot taken when the dialog was opened.

export type SeatSnapshot = {
  unlimitedDevices: boolean;
  /** null when unlimited or unknown. */
  maxDevices: number | null;
  usedDevices: number;
};

export type ApprovalSeatProjection = {
  unlimited: boolean;
  max: number;
  usedBefore: number;
  usedAfter: number;
  availableBefore: number;
  availableAfter: number;
};

/** Seats before and after approving one pending device. */
export function projectApprovalSeats(seats: SeatSnapshot): ApprovalSeatProjection {
  const max = seats.maxDevices ?? 0;
  const usedBefore = Math.max(0, seats.usedDevices);
  const usedAfter = usedBefore + 1;
  return {
    unlimited: seats.unlimitedDevices,
    max,
    usedBefore,
    usedAfter,
    availableBefore: seats.unlimitedDevices ? Number.POSITIVE_INFINITY : Math.max(0, max - usedBefore),
    availableAfter: seats.unlimitedDevices ? Number.POSITIVE_INFINITY : Math.max(0, max - usedAfter),
  };
}

export type ApprovedSeatNumbers = {
  unlimited: boolean;
  used: number;
  max: number;
  available: number;
};

/** Seat numbers from the approve response (`seatSummary`), or null when absent. */
export function seatsFromActionResponse(response: unknown): ApprovedSeatNumbers | null {
  const summary = (response as { seatSummary?: unknown } | null | undefined)?.seatSummary as
    | { used?: unknown; maxDevices?: unknown; remainingSeats?: unknown }
    | undefined;
  if (!summary || typeof summary.used !== "number") return null;
  const unlimited = summary.maxDevices == null;
  const max = typeof summary.maxDevices === "number" ? summary.maxDevices : 0;
  return {
    unlimited,
    used: summary.used,
    max,
    available: unlimited
      ? Number.POSITIVE_INFINITY
      : typeof summary.remainingSeats === "number"
        ? summary.remainingSeats
        : Math.max(0, max - summary.used),
  };
}

function fill(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.split(`{{${key}}}`).join(value),
    template,
  );
}

export type DeviceSeatLabels = {
  approveNotice: string;
  approveNoticeUnlimited: string;
  approvedToast: string;
  approvedToastUnlimited: string;
};

/** Notice text of the approval confirmation dialog (numbers after approval). */
export function approvalDialogNotice(seats: SeatSnapshot, labels: DeviceSeatLabels): string {
  const p = projectApprovalSeats(seats);
  if (p.unlimited) {
    return fill(labels.approveNoticeUnlimited, { used: String(p.usedBefore), usedAfter: String(p.usedAfter) });
  }
  return fill(labels.approveNotice, {
    used: String(p.usedBefore),
    max: String(p.max),
    usedAfter: String(p.usedAfter),
    remaining: String(p.availableAfter),
  });
}

/** Toast text after a completed approval, from the server's seat numbers. */
export function approvedToastText(
  action: string,
  response: unknown,
  labels: DeviceSeatLabels,
): string {
  const seats = seatsFromActionResponse(response);
  if (!seats) return action;
  const detail = seats.unlimited
    ? fill(labels.approvedToastUnlimited, { used: String(seats.used) })
    : fill(labels.approvedToast, {
        used: String(seats.used),
        max: String(seats.max),
        remaining: String(seats.available),
      });
  return `${action} · ${detail}`;
}
