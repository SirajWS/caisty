// QA-043 (FIX.03A) — the Core trial is 60 days everywhere: config and copy.
import { describe, expect, it } from "vitest";

import { TRIAL_DAYS } from "./pricing";
import { landing } from "../lib/translations/landing";
import { landingTn } from "../lib/translations/landingTn";
import { pricing } from "../lib/translations/pricing";

const THIRTY_DAYS = /(^|[^\d])30(?=[\s \-‑]*(Tage|Tagen|day|days|jours|jour|giorni|días|dias|يوم))/;

describe("QA-043 60-day trial", () => {
  it("public build trial is 60 days", () => {
    expect(TRIAL_DAYS).toBe(60);
  });

  it("no website or pricing copy promises a 30-day trial", () => {
    const copy = JSON.stringify([landing, landingTn, pricing]);
    expect(copy).not.toMatch(THIRTY_DAYS);
    expect(copy).toMatch(/60-day trial/);
    expect(copy).toMatch(/60-Tage/);
  });
});
