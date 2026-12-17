import { describe, expect, it } from "vitest";

import { millisecondWindow } from "../timestampMillis.js";

describe("millisecondWindow (QA-056)", () => {
  it("covers every microsecond value that reads back as the same JS Date", () => {
    // DB value 10:00:00.123456 is read by node-postgres as .123 (truncated)
    const read = new Date("2026-12-17T10:00:00.123Z");
    const { from, to } = millisecondWindow(read);
    const micro = Date.parse("2026-12-17T10:00:00.123Z") + 0.456;
    expect(micro >= from.getTime() && micro < to.getTime()).toBe(true);
    expect(to.getTime() - from.getTime()).toBe(1);
  });

  it("does not match the next millisecond (a real concurrent change)", () => {
    const { to } = millisecondWindow(new Date("2026-12-17T10:00:00.123Z"));
    expect(Date.parse("2026-12-17T10:00:00.124Z") < to.getTime()).toBe(false);
  });
});
