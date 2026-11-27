import { describe, expect, it } from "vitest";

import { isHttpImageUrl } from "./catalogPrice";

function displayableProductImage(src: string | null | undefined, broken = false): boolean {
  return Boolean(src && isHttpImageUrl(src) && src.trim() !== "" && !broken);
}

describe("product image display", () => {
  it("uses a placeholder for missing, local, data, and broken images", () => {
    expect(displayableProductImage(null)).toBe(false);
    expect(displayableProductImage("")).toBe(false);
    expect(displayableProductImage("/local.png")).toBe(false);
    expect(displayableProductImage("data:image/png;base64,aaa")).toBe(false);
    expect(displayableProductImage("https://cdn.example/p.png", true)).toBe(false);
    expect(displayableProductImage("https://cdn.example/p.png")).toBe(true);
  });
});
