// REPORTS.TIMEZONE.1 — the organization timezone alone decides the business date;
// New York (DST) and Panama (no DST) diverge during US daylight time only, and an
// unset timezone keeps the explicit legacy Europe/Berlin calendar.
import { describe, expect, it } from "vitest";

import { LEGACY_REPORTING_TIMEZONE, resolveReportingTimeZone } from "../orgTimezone.js";
import { calendarDateInTimeZone, windowTimeZone } from "../portalReportsPeriod.js";
import { instantCalendarDate } from "../financialReporting.js";

const NY = "America/New_York";
const PA = "America/Panama";

describe("REPORTS.TIMEZONE.1 business date", () => {
  it("23:30 New York time on the spring-forward day is still 8 March", () => {
    const at = new Date("2026-03-09T03:30:00.000Z"); // 23:30 EDT
    expect(calendarDateInTimeZone(at, NY)).toBe("2026-03-08");
    expect(calendarDateInTimeZone(at, PA)).toBe("2026-03-08"); // 22:30 Panama
    // 00:30 New York on 9 March is still 23:30 on 8 March in Panama.
    const next = new Date("2026-03-09T04:30:00.000Z");
    expect(calendarDateInTimeZone(next, NY)).toBe("2026-03-09");
    expect(calendarDateInTimeZone(next, PA)).toBe("2026-03-08");
  });

  it("23:30 New York time on the fall-back day is still 1 November; Panama agrees afterwards", () => {
    const at = new Date("2026-11-02T04:30:00.000Z"); // 23:30 EST
    expect(calendarDateInTimeZone(at, NY)).toBe("2026-11-01");
    expect(calendarDateInTimeZone(at, PA)).toBe("2026-11-01");
    // The extra hour: 01:30 EDT and 01:30 EST are both 1 November.
    expect(calendarDateInTimeZone(new Date("2026-11-01T05:30:00.000Z"), NY)).toBe("2026-11-01");
    expect(calendarDateInTimeZone(new Date("2026-11-01T06:30:00.000Z"), NY)).toBe("2026-11-01");
  });

  it("the configured timezone, never the country, selects the calendar", () => {
    const at = "2026-07-14T04:30:00.000Z";
    expect(instantCalendarDate(at, PA)).toBe("2026-07-13"); // QA USA configured as Panama
    expect(instantCalendarDate(at, NY)).toBe("2026-07-14");
  });

  it("an unset or invalid timezone resolves to the legacy Europe/Berlin calendar", () => {
    expect(resolveReportingTimeZone(null)).toBe(LEGACY_REPORTING_TIMEZONE);
    expect(resolveReportingTimeZone("")).toBe("Europe/Berlin");
    expect(windowTimeZone({})).toBe("Europe/Berlin");
    expect(resolveReportingTimeZone(PA)).toBe(PA);
    // 22:30 UTC on 13 July is 00:30 on 14 July in Berlin.
    expect(instantCalendarDate("2026-07-13T22:30:00.000Z", resolveReportingTimeZone(null))).toBe(
      "2026-07-14",
    );
  });
});
