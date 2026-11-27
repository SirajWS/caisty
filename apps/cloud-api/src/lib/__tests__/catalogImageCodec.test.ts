import { describe, expect, it } from "vitest";

import {
  CATALOG_IMAGE_MAX_EDGE,
  decodeCatalogImagePayload,
  sniffCatalogImageType,
} from "../catalogImageCodec.js";

const jpegMagic = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");

function pngHeader(width: number, height: number) {
  const bytes = Buffer.alloc(24);
  pngSignature.copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe("catalogImageCodec", () => {
  it("sniffs jpeg and png magic bytes", () => {
    expect(sniffCatalogImageType(jpegMagic)).toBe("image/jpeg");
    expect(sniffCatalogImageType(pngSignature)).toBe("image/png");
    expect(sniffCatalogImageType(svg)).toBeNull();
  });

  it("rejects SVG, empty payloads, and oversized dimensions", () => {
    expect(
      decodeCatalogImagePayload({ bytesBase64: svg.toString("base64") }).ok,
    ).toBe(false);
    expect(decodeCatalogImagePayload({}).ok).toBe(false);
    const huge = decodeCatalogImagePayload({
      bytesBase64: pngHeader(CATALOG_IMAGE_MAX_EDGE + 1, 10).toString("base64"),
    });
    expect(huge.ok).toBe(false);
    if (!huge.ok) expect(huge.code).toBe("image_dimensions_exceeded");
  });

  it("accepts a png data URL after magic-byte and dimension checks", () => {
    const png = pngHeader(32, 24);
    const decoded = decodeCatalogImagePayload({
      dataUrl: `data:image/png;base64,${png.toString("base64")}`,
    });
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.contentType).toBe("image/png");
      expect(decoded.width).toBe(32);
      expect(decoded.height).toBe(24);
    }
  });
});
