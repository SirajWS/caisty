import { describe, expect, it } from "vitest";
import {
  BRANDING_ASSET_MAX_BYTES,
  LOGO_MAX_WIDTH_PX,
  canonicalDataUrl,
  downscaleNearest,
  isUniformBlocks,
  largestUniformBlock,
  pixelsEqual,
  prepareBrandingImage,
  sha256OfText,
  sniffBrandingMime,
  upscaleNearest,
  type BrandingCodec,
  type BrandingMime,
  type Pixels,
} from "./brandingImage";

const MAGIC: Record<BrandingMime, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};

/**
 * Fake codec: encoded bytes = magic + 4-byte id + padding to a size that
 * models the format (bytes per pixel). decode returns the registered pixels.
 */
function fakeCodec(opts: { pngBpp?: number; webpBpp?: number; corruptRoundTrip?: boolean } = {}) {
  const registry = new Map<number, Pixels>();
  let next = 1;
  const make = (mime: BrandingMime, px: Pixels, size: number): Uint8Array => {
    const id = next++;
    registry.set(id, px);
    const head = MAGIC[mime];
    const bytes = new Uint8Array(Math.max(size, head.length + 4));
    bytes.set(head, 0);
    new DataView(bytes.buffer).setUint32(head.length, id);
    return bytes;
  };
  const read = (bytes: Uint8Array): Pixels => {
    const mime = sniffBrandingMime(bytes)!;
    const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(MAGIC[mime].length);
    const px = registry.get(id);
    if (!px) throw new Error("unknown");
    return px;
  };
  const codec: BrandingCodec = {
    async decode(bytes) {
      const px = read(bytes);
      if (opts.corruptRoundTrip && registry.size > 1 && px !== [...registry.values()][0]) {
        const data = new Uint8ClampedArray(px.data);
        data[0] = (data[0] + 1) % 256; // one changed pixel channel
        return { ...px, data };
      }
      return px;
    },
    async encode(px, mime) {
      const bpp = mime === "image/webp" ? (opts.webpBpp ?? 0.5) : (opts.pngBpp ?? 1);
      return make(mime, px, Math.ceil(px.width * px.height * bpp));
    },
    async resize(px, width, height) {
      // Keep alpha of the first pixel to model transparency preservation.
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) data.set(px.data.subarray(0, 4), i);
      return { width, height, data };
    },
  };
  return { codec, input: (mime: BrandingMime, px: Pixels, size: number) => make(mime, px, size) };
}

function solid(width: number, height: number, rgba = [0, 0, 0, 255]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

/** QR-like: random modules of `module` px, with a 4-module white quiet zone. */
function qrLike(modules: number, module: number, seed = 7): Pixels {
  const total = modules + 8;
  const size = total * module;
  const px = solid(size, size, [255, 255, 255, 255]);
  let s = seed;
  for (let my = 4; my < 4 + modules; my += 1) {
    for (let mx = 4; mx < 4 + modules; mx += 1) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      if (s % 2) continue;
      for (let y = my * module; y < (my + 1) * module; y += 1) {
        for (let x = mx * module; x < (mx + 1) * module; x += 1) px.data.set([0, 0, 0, 255], (y * size + x) * 4);
      }
    }
  }
  return px;
}

function noise(width: number, height: number): Pixels {
  const px = solid(width, height);
  let s = 3;
  for (let i = 0; i < px.data.length; i += 4) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    px.data[i] = s & 255;
  }
  return px;
}

describe("sniffBrandingMime", () => {
  it("detects PNG / JPEG / WebP by magic bytes and refuses others", () => {
    expect(sniffBrandingMime(new Uint8Array(MAGIC["image/png"]))).toBe("image/png");
    expect(sniffBrandingMime(new Uint8Array(MAGIC["image/jpeg"]))).toBe("image/jpeg");
    expect(sniffBrandingMime(new Uint8Array(MAGIC["image/webp"]))).toBe("image/webp");
    expect(sniffBrandingMime(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffBrandingMime(new TextEncoder().encode("GIF89a......"))).toBeNull();
  });
});

describe("uniform blocks (QR modules + quiet zone)", () => {
  it("finds the module size and round-trips exactly", () => {
    const qr = qrLike(25, 6);
    expect(largestUniformBlock(qr)).toBe(6);
    expect(isUniformBlocks(qr, 4)).toBe(false);
    const small = downscaleNearest(qr, 6);
    expect(small.width).toBe(33); // 25 modules + 2×4 quiet zone
    expect(pixelsEqual(upscaleNearest(small, 6), qr)).toBe(true);
  });
  it("noise has no uniform blocks", () => {
    expect(largestUniformBlock(noise(64, 64))).toBe(1);
  });
});

describe("prepareBrandingImage — rejections", () => {
  it("rejects empty and unsupported files clearly", async () => {
    const { codec } = fakeCodec();
    expect(await prepareBrandingImage(new Uint8Array(), "logo", codec)).toEqual({ ok: false, reason: "empty" });
    const svg = new TextEncoder().encode("<svg/>");
    expect(await prepareBrandingImage(svg, "logo", codec)).toMatchObject({ ok: false, reason: "unsupported_format" });
  });
  it("rejects undecodable data", async () => {
    const { codec } = fakeCodec();
    const bytes = new Uint8Array([...MAGIC["image/png"], 0, 0, 0, 99]);
    expect(await prepareBrandingImage(bytes, "logo", codec)).toMatchObject({ ok: false, reason: "decode_failed" });
  });
});

describe("prepareBrandingImage — footer QR / image (lossless only)", () => {
  it("keeps an image that fits byte-for-byte; hash = SHA-256 of the canonical data URL", async () => {
    const { codec, input } = fakeCodec();
    const bytes = input("image/jpeg", qrLike(25, 4), 40_000);
    const out = await prepareBrandingImage(bytes, "footerImage", codec);
    expect(out).toMatchObject({ ok: true, method: "original", mimeType: "image/jpeg", byteSize: 40_000 });
    if (!out.ok) throw new Error();
    expect(out.dataUrl).toBe(canonicalDataUrl("image/jpeg", bytes));
    expect(out.sha256).toBe(await sha256OfText(out.dataUrl));
  });

  it("reduces an oversized QR by whole modules, verified pixel-exact (quiet zone kept)", async () => {
    const { codec, input } = fakeCodec({ pngBpp: 1 });
    const qr = qrLike(41, 20); // 980×980 px → PNG ~960 KB at 1 B/px
    const out = await prepareBrandingImage(input("image/png", qr, 1_200_000), "footerImage", codec);
    expect(out).toMatchObject({ ok: true, method: "lossless_reduced", verifiedLossless: true, mimeType: "image/png" });
    if (!out.ok) throw new Error();
    expect(out.byteSize).toBeLessThanOrEqual(BRANDING_ASSET_MAX_BYTES);
    expect(qr.width % out.width).toBe(0);
    expect(out.width * (qr.width / out.width)).toBe(qr.width);
    // Mildest factor that fits is chosen (not the most aggressive).
    expect(out.width).toBe(qr.width / 2);
  });

  it("rejects instead of blurring when no lossless reduction fits", async () => {
    const { codec, input } = fakeCodec({ pngBpp: 1 });
    const out = await prepareBrandingImage(input("image/png", noise(800, 800), 900_000), "footerImage", codec);
    expect(out).toMatchObject({ ok: false, reason: "qr_cannot_reduce_losslessly" });
  });

  it("rejects when the round-trip verification finds any changed pixel", async () => {
    const { codec, input } = fakeCodec({ pngBpp: 1, corruptRoundTrip: true });
    const out = await prepareBrandingImage(input("image/png", qrLike(41, 20), 1_200_000), "footerImage", codec);
    expect(out).toMatchObject({ ok: false, reason: "qr_cannot_reduce_losslessly" });
  });
});

describe("prepareBrandingImage — logo", () => {
  it("keeps a logo that fits the receipt width and size unchanged", async () => {
    const { codec, input } = fakeCodec();
    const bytes = input("image/png", solid(400, 120, [0, 0, 0, 0]), 20_000);
    expect(await prepareBrandingImage(bytes, "logo", codec)).toMatchObject({ ok: true, method: "original", byteSize: 20_000 });
  });

  it("scales a wide logo to 576 px, keeping aspect ratio and transparency (PNG)", async () => {
    const { codec, input } = fakeCodec({ pngBpp: 1 });
    const out = await prepareBrandingImage(input("image/png", solid(2000, 500, [10, 20, 30, 0]), 900_000), "logo", codec);
    expect(out).toMatchObject({ ok: true, method: "resized", mimeType: "image/png", width: LOGO_MAX_WIDTH_PX, height: 144 });
  });

  it("re-encodes an oversized logo that is already narrow enough", async () => {
    const { codec, input } = fakeCodec({ pngBpp: 1 });
    const out = await prepareBrandingImage(input("image/jpeg", solid(500, 500), 700_000), "logo", codec);
    expect(out).toMatchObject({ ok: true, method: "reencoded", mimeType: "image/png" });
  });

  it("falls back to WebP when PNG cannot fit, and rejects when nothing fits", async () => {
    const webp = fakeCodec({ pngBpp: 4, webpBpp: 0.5 });
    const out = await prepareBrandingImage(webp.input("image/png", solid(2000, 2000), 2_000_000), "logo", webp.codec);
    expect(out).toMatchObject({ ok: true, method: "webp", mimeType: "image/webp" });
    const none = fakeCodec({ pngBpp: 4, webpBpp: 4 });
    const out2 = await prepareBrandingImage(none.input("image/png", solid(2000, 2000), 2_000_000), "logo", none.codec);
    expect(out2).toMatchObject({ ok: false, reason: "too_large" });
  });
});
