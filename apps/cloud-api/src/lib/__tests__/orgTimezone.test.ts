// CURRENCY.INTL.1 — organization timezone for business dates and reporting
// boundaries: validation, legacy default, midnight boundaries and daylight
// saving transitions. Pure functions only; no database.
import { describe, expect, it } from "vitest";

import {
  LEGACY_REPORTING_TIMEZONE,
  isValidIanaTimeZone,
  normalizeIanaTimeZone,
  resolveReportingTimeZone,
} from "../orgTimezone.js";
import {
  calendarDateInTimeZone,
  parseCustomReportRange,
  parsePortalReportsSummaryQuery,
  PortalReportsQueryError,
  reportsTodayIso,
  sqlInReportWindow,
  windowTimeZone,
} from "../portalReportsPeriod.js";
import { getBerlinDateParts, berlinDayBucketKey } from "../portalReports.js";
import { reportingCalendarBounds } from "../portalFinancialReportingLoad.js";

describe("IANA timezone validation", () => {
  it.each([
    "Europe/Berlin",
    "Africa/Tunis",
    "America/New_York",
    "Asia/Tokyo",
    "Africa/Casablanca",
    "Africa/Tripoli",
    "UTC",
  ])("accepts %s", (tz) => {
    expect(normalizeIanaTimeZone(tz)).toBe(tz);
    expect(isValidIanaTimeZone(tz)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "Mars/Base",
    "+01:00",
    "GMT+1",
    "Europe/Berlin; DROP TABLE x",
    "../etc/passwd",
    "x".repeat(80),
    null,
    undefined,
    42,
  ])("rejects %j", (tz) => {
    expect(normalizeIanaTimeZone(tz)).toBeNull();
    expect(isValidIanaTimeZone(tz)).toBe(false);
  });

  it("keeps the legacy Europe/Berlin calendar when no valid timezone is configured", () => {
    expect(LEGACY_REPORTING_TIMEZONE).toBe("Europe/Berlin");
    expect(resolveReportingTimeZone(null)).toBe("Europe/Berlin");
    expect(resolveReportingTimeZone("Mars/Base")).toBe("Europe/Berlin");
    expect(resolveReportingTimeZone("Africa/Tunis")).toBe("Africa/Tunis");
  });
});

describe("business date at midnight boundaries", () => {
  // 2026-12-07 23:30 UTC — a different calendar day depending on the timezone.
  const instant = new Date("2026-12-07T23:30:00.000Z");

  it.each([
    ["Europe/Berlin", "2026-12-08"],
    ["Africa/Tunis", "2026-12-08"],
    ["Asia/Tokyo", "2026-12-08"],
    ["America/New_York", "2026-12-07"],
    ["UTC", "2026-12-07"],
  ])("%s → %s", (tz, day) => {
    expect(calendarDateInTimeZone(instant, tz)).toBe(day);
    expect(reportsTodayIso(instant, tz)).toBe(day);
    expect(berlinDayBucketKey(instant, tz)).toBe(day);
  });

  it("one second before and at local midnight fall on consecutive days", () => {
    // Midnight in Tunis (UTC+1, no DST) is 23:00 UTC.
    expect(calendarDateInTimeZone(new Date("2026-07-01T22:59:59.000Z"), "Africa/Tunis")).toBe(
      "2026-07-01",
    );
    expect(calendarDateInTimeZone(new Date("2026-07-01T23:00:00.000Z"), "Africa/Tunis")).toBe(
      "2026-07-02",
    );
  });

  it("Tunis and Berlin differ in summer (Berlin CEST UTC+2, Tunis UTC+1)", () => {
    const summer = new Date("2026-07-01T22:30:00.000Z");
    expect(calendarDateInTimeZone(summer, "Europe/Berlin")).toBe("2026-07-02");
    expect(calendarDateInTimeZone(summer, "Africa/Tunis")).toBe("2026-07-01");
  });
});

describe("daylight saving time transitions", () => {
  it("Europe/Berlin spring forward (2026-03-29 02:00 → 03:00)", () => {
    expect(getBerlinDateParts(new Date("2026-03-29T00:59:00.000Z"), "Europe/Berlin")).toMatchObject({
      day: 29,
      hour: 1,
    });
    expect(getBerlinDateParts(new Date("2026-03-29T01:00:00.000Z"), "Europe/Berlin")).toMatchObject({
      day: 29,
      hour: 3,
    });
  });

  it("America/New_York fall back (2026-11-01): 01:30 EDT and 01:30 EST share the hour bucket", () => {
    const edt = getBerlinDateParts(new Date("2026-11-01T05:30:00.000Z"), "America/New_York");
    const est = getBerlinDateParts(new Date("2026-11-01T06:30:00.000Z"), "America/New_York");
    expect(edt).toMatchObject({ year: 2026, month: 11, day: 1, hour: 1 });
    expect(est).toMatchObject({ year: 2026, month: 11, day: 1, hour: 1 });
  });

  it("America/New_York spring forward keeps the evening before on the previous day", () => {
    // 2026-03-08 04:30 UTC = 2026-03-07 23:30 EST.
    expect(calendarDateInTimeZone(new Date("2026-03-08T04:30:00.000Z"), "America/New_York")).toBe(
      "2026-03-07",
    );
    // 2026-03-08 07:30 UTC = 03:30 EDT (02:00–03:00 does not exist).
    expect(getBerlinDateParts(new Date("2026-03-08T07:30:00.000Z"), "America/New_York")).toMatchObject({
      day: 8,
      hour: 3,
    });
  });
});

describe("reporting windows carry the organization timezone", () => {
  const now = new Date("2026-12-07T23:30:00.000Z");

  it("a window without timezone keeps the legacy calendar", () => {
    const window = parsePortalReportsSummaryQuery({ period: "today" }, now);
    expect(window).toEqual({ kind: "preset", period: "today" });
    expect(windowTimeZone(window)).toBe("Europe/Berlin");
    expect(reportingCalendarBounds(window, now)).toEqual({
      fromInclusive: "2026-12-08",
      toInclusive: "2026-12-08",
    });
  });

  it("'today' follows the organization timezone", () => {
    const ny = parsePortalReportsSummaryQuery({ period: "today" }, now, "America/New_York");
    expect(ny).toEqual({ kind: "preset", period: "today", timeZone: "America/New_York" });
    expect(reportingCalendarBounds(ny, now)).toEqual({
      fromInclusive: "2026-12-07",
      toInclusive: "2026-12-07",
    });
    const tokyo = parsePortalReportsSummaryQuery({ period: "today" }, now, "Asia/Tokyo");
    expect(reportingCalendarBounds(tokyo, now)).toEqual({
      fromInclusive: "2026-12-08",
      toInclusive: "2026-12-08",
    });
  });

  it("future-date validation uses the organization's today", () => {
    expect(parseCustomReportRange("2026-12-08", "2026-12-08", now, "Asia/Tokyo")).toEqual({
      from: "2026-12-08",
      to: "2026-12-08",
    });
    expect(() => parseCustomReportRange("2026-12-08", "2026-12-08", now, "America/New_York")).toThrow(
      PortalReportsQueryError,
    );
  });

  it("SQL boundaries are parameterized with the window timezone", () => {
    const custom = sqlInReportWindow("sold_at", {
      kind: "custom",
      period: "custom",
      from: "2026-03-29",
      to: "2026-03-29",
      timeZone: "Africa/Tunis",
    });
    const serialized = JSON.stringify(custom);
    expect(serialized).toContain("Africa/Tunis");
    expect(serialized).not.toContain("Europe/Berlin");
    const legacy = JSON.stringify(
      sqlInReportWindow("sold_at", { kind: "preset", period: "today" }),
    );
    expect(legacy).toContain("Europe/Berlin");
  });
});
