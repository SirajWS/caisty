import { describe, expect, it } from "vitest";

import { portalEn } from "../translations/portal/en";
import {
  approvalDialogNotice,
  approvedToastText,
  projectApprovalSeats,
  seatsFromActionResponse,
} from "./deviceSeatDisplay";

const L = portalEn.deviceSeats;

// QA Pro licence: 3 seats, K01 active, one pending device.
const BEFORE = { unlimitedDevices: false, maxDevices: 3, usedDevices: 1 };

describe("DEVICE.SEATS.DISPLAY.1 approval seat numbers", () => {
  it("before approval: 1 of 3 occupied, 2 available; the dialog announces 2 of 3 and 1 available after approval", () => {
    const p = projectApprovalSeats(BEFORE);
    expect(p).toMatchObject({ usedBefore: 1, availableBefore: 2, usedAfter: 2, availableAfter: 1, max: 3 });
    const notice = approvalDialogNotice(BEFORE, L);
    expect(notice).toBe("Currently 1 of 3 seats occupied. After approval: 2 of 3 occupied · 1 available.");
    expect(notice).not.toContain("2 available");
  });

  it("after approval the server numbers (2 of 3, 1 available) are shown, not the pre-approval state", () => {
    const response = { ok: true, seatSummary: { used: 2, maxDevices: 3, remainingSeats: 1 } };
    expect(seatsFromActionResponse(response)).toEqual({ unlimited: false, used: 2, max: 3, available: 1 });
    expect(approvedToastText("Approve device", response, L)).toBe(
      "Approve device · 2 of 3 seats occupied · 1 available",
    );
  });

  it("the last free seat leaves 0 available, never negative", () => {
    const p = projectApprovalSeats({ unlimitedDevices: false, maxDevices: 3, usedDevices: 2 });
    expect(p.availableAfter).toBe(0);
    expect(projectApprovalSeats({ unlimitedDevices: false, maxDevices: 3, usedDevices: 3 }).availableAfter).toBe(0);
  });

  it("unlimited plans have no seat arithmetic", () => {
    const unlimited = { unlimitedDevices: true, maxDevices: null, usedDevices: 4 };
    expect(approvalDialogNotice(unlimited, L)).toBe(
      "Currently 4 device seats in use · unlimited plan. After approval: 5 in use.",
    );
    const response = { seatSummary: { used: 5, maxDevices: null, remainingSeats: Number.MAX_SAFE_INTEGER } };
    expect(approvedToastText("Approve device", response, L)).toBe(
      "Approve device · 5 device seats in use · unlimited plan",
    );
  });

  it("a response without seat numbers falls back to the plain action label", () => {
    expect(seatsFromActionResponse({ ok: true })).toBeNull();
    expect(approvedToastText("Approve device", { ok: true }, L)).toBe("Approve device");
    expect(approvedToastText("Approve device", undefined, L)).toBe("Approve device");
  });
});
