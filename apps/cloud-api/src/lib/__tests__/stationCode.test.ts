import { describe, expect, it } from "vitest";

import {
  STATION_CODE_RE,
  formatStationCode,
  parseStationReceiptNumber,
  parseStationSequence,
} from "../stationCode.js";

describe("station codes", () => {
  it("formats K01 through K100 without collision", () => {
    expect(formatStationCode(1)).toBe("K01");
    expect(formatStationCode(2)).toBe("K02");
    expect(formatStationCode(99)).toBe("K99");
    expect(formatStationCode(100)).toBe("K100");
  });

  it("parses station sequences", () => {
    expect(parseStationSequence("K01")).toBe(1);
    expect(parseStationSequence("K100")).toBe(100);
    expect(parseStationSequence("web")).toBeNull();
  });

  it("parses the B5 receipt number format", () => {
    expect(parseStationReceiptNumber("R20261119-K01-0001")).toEqual({
      date: "20261119",
      stationCode: "K01",
      sequence: "0001",
    });
    expect(parseStationReceiptNumber("R20261119-K100-0001")?.stationCode).toBe(
      "K100",
    );
    expect(parseStationReceiptNumber("R20261119-0001")).toBeNull();
    expect(parseStationReceiptNumber("R20261119-K1-0001")).toBeNull();
    expect(parseStationReceiptNumber("R20261119-K01-001")).toBeNull();
  });
});

describe("STATION.CODE.K100.1 shared rule (K + 2-4 digits)", () => {
  it("accepts K01..K9999 and rejects everything else", () => {
    for (const ok of ["K01", "K99", "K100", "K1000", "K9999"]) expect(STATION_CODE_RE.test(ok)).toBe(true);
    for (const bad of ["K1", "K10000", "k01", "K0A", "web", "K"]) expect(STATION_CODE_RE.test(bad)).toBe(false);
  });

  it("formats and parses K1000-style codes and receipt numbers", () => {
    expect(formatStationCode(1000)).toBe("K1000");
    expect(() => formatStationCode(10000)).toThrow();
    expect(parseStationSequence("K1000")).toBe(1000);
    expect(parseStationSequence("K10000")).toBeNull();
    expect(parseStationReceiptNumber("R20261119-K1000-0001")?.stationCode).toBe("K1000");
    expect(parseStationReceiptNumber("R20261119-K10000-0001")).toBeNull();
  });
});
