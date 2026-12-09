import { describe, expect, it } from "vitest";

import { formatMinorAsMajor } from "./csvMoney";

describe("formatMinorAsMajor (EXPORT.CSV.PRECISION.1)", () => {
  it("keeps trailing zeros at the currency precision", () => {
    expect(formatMinorAsMajor(18800, 3)).toBe("18.800");
    expect(formatMinorAsMajor(7000, 3)).toBe("7.000");
    expect(formatMinorAsMajor(300, 3)).toBe("0.300");
    expect(formatMinorAsMajor(5, 3)).toBe("0.005");
    expect(formatMinorAsMajor(1250, 2)).toBe("12.50");
    expect(formatMinorAsMajor(1250, 0)).toBe("1250");
    expect(formatMinorAsMajor(0, 3)).toBe("0.000");
  });
  it("keeps the sign and handles empty values", () => {
    expect(formatMinorAsMajor(-7000, 3)).toBe("-7.000");
    expect(formatMinorAsMajor(-5, 3)).toBe("-0.005");
    expect(formatMinorAsMajor(null, 3)).toBe("");
    expect(formatMinorAsMajor(undefined, 2)).toBe("");
    expect(formatMinorAsMajor(Number.NaN, 2)).toBe("");
  });
});
