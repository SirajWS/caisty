import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES, normalizeDefaultLanguage } from "../businessProfileRules.js";

describe("organization language", () => {
  it("round-trips the seven canonical languages", () => {
    const expected = ["en", "de", "fr", "ar", "it", "es", "pt-PT"];
    expect(SUPPORTED_LANGUAGES).toEqual(expected);
    expect(expected.map(normalizeDefaultLanguage)).toEqual(expected);
  });

  it("accepts existing Portuguese spellings and rejects unsupported updates", () => {
    for (const tag of ["pt", "PT-PT", "pt_pt"]) expect(normalizeDefaultLanguage(tag)).toBe("pt-PT");
    for (const tag of ["tr", "nl", "el", "", null, 2]) expect(normalizeDefaultLanguage(tag)).toBeNull();
  });
});
