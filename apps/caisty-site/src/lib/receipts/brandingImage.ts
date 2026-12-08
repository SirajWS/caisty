/**
 * RECEIPT.BRANDING.CLOUD.1 — safe image preparation before a branding image
 * is stored (logo, custom footer QR / image).
 *
 * Rules
 * - Formats: PNG, JPEG, WebP (what Cloud stores and POS / Portal PDFs render).
 *   Anything else is rejected with a clear reason — never silently dropped.
 * - Stored asset ≤ 512 KiB (Cloud limit).
 * - An image that already fits is stored byte-for-byte (no re-encoding).
 * - Logo: scaled down (never up) to the widest supported receipt width
 *   (80 mm thermal @ 203 dpi = 576 px; 58 mm = 384 px is a subset), aspect
 *   ratio and transparency kept (PNG; WebP only if PNG cannot fit).
 * - Footer QR / image: LOSSLESS ONLY. The image may only be reduced by an
 *   integer factor that maps every k×k block of identical pixels to one pixel
 *   (QR modules and quiet zone keep their exact geometry), and the result is
 *   verified by scaling it back up and comparing every pixel with the
 *   original. If that cannot reach 512 KiB the image is rejected (never
 *   blurred or recompressed lossily), so QR readability is exactly preserved.
 *
 * The pixel logic is pure (tested); decoding / encoding is a small codec that
 * uses canvas in the browser and is injected in tests.
 */

export const BRANDING_ASSET_MAX_BYTES = 524_288;
export const LOGO_MAX_WIDTH_PX = 576;
export const SUPPORTED_BRANDING_MIME = ["image/png", "image/jpeg", "image/webp"] as const;
export type BrandingMime = (typeof SUPPORTED_BRANDING_MIME)[number];
export type BrandingImageKind = "logo" | "footerImage";

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export type BrandingCodec = {
  decode: (bytes: Uint8Array, mime: BrandingMime) => Promise<Pixels>;
  encode: (pixels: Pixels, mime: BrandingMime, quality?: number) => Promise<Uint8Array>;
  /** Smooth (area / bicubic) resize for logos. */
  resize: (pixels: Pixels, width: number, height: number) => Promise<Pixels>;
};

export type PreparedBrandingImage = {
  ok: true;
  dataUrl: string;
  sha256: string;
  mimeType: BrandingMime;
  byteSize: number;
  width: number;
  height: number;
  originalByteSize: number;
  originalWidth: number;
  originalHeight: number;
  /** "original" = stored byte-for-byte; otherwise how it was reduced. */
  method: "original" | "resized" | "reencoded" | "lossless_reduced" | "webp";
  /** Footer image: lossless round-trip verified (always true when reduced). */
  verifiedLossless: boolean;
};

export type BrandingImageRejection = {
  ok: false;
  reason: "unsupported_format" | "empty" | "decode_failed" | "too_large" | "qr_cannot_reduce_losslessly";
  byteSize?: number;
};

// ---------------------------------------------------------------------------
// Bytes / data URLs
// ---------------------------------------------------------------------------

/** Detect the real format from magic bytes (never trust the file name / type). */
export function sniffBrandingMime(bytes: Uint8Array): BrandingMime | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Canonical data URL — the exact string whose SHA-256 is the asset reference. */
export function canonicalDataUrl(mime: BrandingMime, bytes: Uint8Array): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export async function sha256OfText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Pixel logic (pure)
// ---------------------------------------------------------------------------

function samePixel(d: Uint8ClampedArray, a: number, b: number): boolean {
  return d[a] === d[b] && d[a + 1] === d[b + 1] && d[a + 2] === d[b + 2] && d[a + 3] === d[b + 3];
}

/** True when every k×k block of the image is one uniform colour (and k divides both sides). */
export function isUniformBlocks(img: Pixels, k: number): boolean {
  if (k < 1 || img.width % k !== 0 || img.height % k !== 0) return false;
  if (k === 1) return true;
  const { width, data } = img;
  for (let by = 0; by < img.height; by += k) {
    for (let bx = 0; bx < width; bx += k) {
      const origin = (by * width + bx) * 4;
      for (let y = by; y < by + k; y += 1) {
        for (let x = bx; x < bx + k; x += 1) {
          if (!samePixel(data, origin, (y * width + x) * 4)) return false;
        }
      }
    }
  }
  return true;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Largest k such that the image is made of uniform k×k blocks (1 = none). */
export function largestUniformBlock(img: Pixels): number {
  const g = gcd(img.width, img.height);
  for (let k = g; k > 1; k -= 1) {
    if (g % k === 0 && isUniformBlocks(img, k)) return k;
  }
  return 1;
}

export function downscaleNearest(img: Pixels, k: number): Pixels {
  const width = img.width / k;
  const height = img.height / k;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = (y * k * img.width + x * k) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = img.data[src];
      data[dst + 1] = img.data[src + 1];
      data[dst + 2] = img.data[src + 2];
      data[dst + 3] = img.data[src + 3];
    }
  }
  return { width, height, data };
}

export function upscaleNearest(img: Pixels, k: number): Pixels {
  const width = img.width * k;
  const height = img.height * k;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = img.data[src];
      data[dst + 1] = img.data[src + 1];
      data[dst + 2] = img.data[src + 2];
      data[dst + 3] = img.data[src + 3];
    }
  }
  return { width, height, data };
}

export function pixelsEqual(a: Pixels, b: Pixels): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i += 1) if (a.data[i] !== b.data[i]) return false;
  return true;
}

/** Lossless reduction factors to try for a footer image, mildest first. */
export function losslessFactors(k: number): number[] {
  const out: number[] = [];
  for (let d = 2; d <= k; d += 1) if (k % d === 0) out.push(d);
  return out;
}

export function logoTargetSize(width: number, height: number, maxWidth = LOGO_MAX_WIDTH_PX): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}

// ---------------------------------------------------------------------------
// Preparation
// ---------------------------------------------------------------------------

async function result(
  mime: BrandingMime,
  bytes: Uint8Array,
  dims: { width: number; height: number },
  original: { byteSize: number; width: number; height: number },
  method: PreparedBrandingImage["method"],
  verifiedLossless: boolean,
): Promise<PreparedBrandingImage> {
  const dataUrl = canonicalDataUrl(mime, bytes);
  return {
    ok: true,
    dataUrl,
    sha256: await sha256OfText(dataUrl),
    mimeType: mime,
    byteSize: bytes.length,
    width: dims.width,
    height: dims.height,
    originalByteSize: original.byteSize,
    originalWidth: original.width,
    originalHeight: original.height,
    method,
    verifiedLossless,
  };
}

/**
 * Prepare an uploaded image for storage. Never throws for user input; a
 * rejection carries the reason shown to the user.
 */
export async function prepareBrandingImage(
  bytes: Uint8Array,
  kind: BrandingImageKind,
  codec: BrandingCodec,
): Promise<PreparedBrandingImage | BrandingImageRejection> {
  if (!bytes.length) return { ok: false, reason: "empty" };
  const mime = sniffBrandingMime(bytes);
  if (!mime) return { ok: false, reason: "unsupported_format", byteSize: bytes.length };
  let pixels: Pixels;
  try {
    pixels = await codec.decode(bytes, mime);
  } catch {
    return { ok: false, reason: "decode_failed", byteSize: bytes.length };
  }
  if (!pixels.width || !pixels.height) return { ok: false, reason: "decode_failed", byteSize: bytes.length };
  const original = { byteSize: bytes.length, width: pixels.width, height: pixels.height };

  if (kind === "footerImage") {
    // Fits: exact original bytes, nothing re-encoded.
    if (bytes.length <= BRANDING_ASSET_MAX_BYTES) return result(mime, bytes, pixels, original, "original", true);
    // Lossless PNG of the same pixels (e.g. an oversized JPEG / un-optimized PNG).
    const candidates: Array<{ k: number; img: Pixels }> = [{ k: 1, img: pixels }];
    for (const k of losslessFactors(largestUniformBlock(pixels))) candidates.push({ k, img: downscaleNearest(pixels, k) });
    for (const { k, img } of candidates) {
      const png = await codec.encode(img, "image/png");
      if (png.length > BRANDING_ASSET_MAX_BYTES) continue;
      // Verify: the stored pixels reproduce the original exactly.
      const back = await codec.decode(png, "image/png");
      if (!pixelsEqual(k === 1 ? back : upscaleNearest(back, k), pixels)) continue;
      return result("image/png", png, img, original, "lossless_reduced", true);
    }
    return { ok: false, reason: "qr_cannot_reduce_losslessly", byteSize: bytes.length };
  }

  // Logo.
  const target = logoTargetSize(pixels.width, pixels.height);
  const needsResize = target.width !== pixels.width;
  if (!needsResize && bytes.length <= BRANDING_ASSET_MAX_BYTES) return result(mime, bytes, pixels, original, "original", false);
  const img = needsResize ? await codec.resize(pixels, target.width, target.height) : pixels;
  const png = await codec.encode(img, "image/png");
  if (png.length <= BRANDING_ASSET_MAX_BYTES) return result("image/png", png, img, original, needsResize ? "resized" : "reencoded", false);
  for (const quality of [0.92, 0.85]) {
    const webp = await codec.encode(img, "image/webp", quality);
    if (sniffBrandingMime(webp) === "image/webp" && webp.length <= BRANDING_ASSET_MAX_BYTES) {
      return result("image/webp", webp, img, original, "webp", false);
    }
  }
  return { ok: false, reason: "too_large", byteSize: bytes.length };
}

// ---------------------------------------------------------------------------
// Browser codec (canvas)
// ---------------------------------------------------------------------------

function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export const browserBrandingCodec: BrandingCodec = {
  async decode(bytes, mime) {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    return { width: canvas.width, height: canvas.height, data };
  },
  async encode(pixels, mime, quality) {
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
    if (!blob) throw new Error("encode_failed");
    return blobToBytes(blob);
  },
  async resize(pixels, width, height) {
    const src = document.createElement("canvas");
    src.width = pixels.width;
    src.height = pixels.height;
    src.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
    // Halve in steps for quality, then the final size.
    let current: HTMLCanvasElement = src;
    while (current.width / 2 >= width) {
      const step = document.createElement("canvas");
      step.width = Math.floor(current.width / 2);
      step.height = Math.max(1, Math.floor(current.height / 2));
      const sctx = step.getContext("2d");
      if (!sctx) break;
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      sctx.drawImage(current, 0, 0, step.width, step.height);
      current = step;
    }
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(current, 0, 0, width, height);
    return { width, height, data: ctx.getImageData(0, 0, width, height).data };
  },
};
