export const CATALOG_IMAGE_MAX_BYTES = 1_500_000;
export const CATALOG_IMAGE_MAX_EDGE = 2048;

export const CATALOG_IMAGE_TYPES = {
  "image/jpeg": { ext: "jpg" },
  "image/png": { ext: "png" },
  "image/webp": { ext: "webp" },
  "image/gif": { ext: "gif" },
} as const;

export type CatalogImageContentType = keyof typeof CATALOG_IMAGE_TYPES;

export function sniffCatalogImageType(
  bytes: Buffer,
): CatalogImageContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6 &&
    (bytes.toString("ascii", 0, 6) === "GIF87a" ||
      bytes.toString("ascii", 0, 6) === "GIF89a")
  ) {
    return "image/gif";
  }
  return null;
}

export function decodeCatalogImagePayload(input: {
  dataUrl?: unknown;
  contentType?: unknown;
  bytesBase64?: unknown;
}):
  | {
      ok: true;
      bytes: Buffer;
      contentType: CatalogImageContentType;
      width: number;
      height: number;
    }
  | { ok: false; code: string; message: string } {
  let bytes: Buffer | null = null;
  if (typeof input.dataUrl === "string" && input.dataUrl.startsWith("data:")) {
    const match = input.dataUrl.match(/^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/s);
    if (!match) {
      return { ok: false, code: "invalid_image", message: "data URL is not a valid base64 image." };
    }
    try {
      bytes = Buffer.from(match[2], "base64");
    } catch {
      return { ok: false, code: "invalid_image", message: "data URL is not valid base64." };
    }
  } else if (typeof input.bytesBase64 === "string" && input.bytesBase64.trim()) {
    try {
      bytes = Buffer.from(input.bytesBase64.trim(), "base64");
    } catch {
      return { ok: false, code: "invalid_image", message: "bytesBase64 is not valid base64." };
    }
  }
  if (!bytes || bytes.length === 0) {
    return { ok: false, code: "invalid_image", message: "Image payload is required." };
  }
  if (bytes.length > CATALOG_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      code: "image_too_large",
      message: `Image must be at most ${CATALOG_IMAGE_MAX_BYTES} bytes.`,
    };
  }
  const sniffed = sniffCatalogImageType(bytes);
  if (!sniffed) {
    return {
      ok: false,
      code: "unsupported_image_type",
      message: "Only JPEG, PNG, WebP, and GIF images are allowed.",
    };
  }
  const dimensions = readCatalogImageDimensions(bytes, sniffed);
  if (!dimensions) {
    return {
      ok: false,
      code: "invalid_image",
      message: "Image dimensions could not be read.",
    };
  }
  if (
    dimensions.width > CATALOG_IMAGE_MAX_EDGE ||
    dimensions.height > CATALOG_IMAGE_MAX_EDGE ||
    dimensions.width < 1 ||
    dimensions.height < 1
  ) {
    return {
      ok: false,
      code: "image_dimensions_exceeded",
      message: `Image edges must be at most ${CATALOG_IMAGE_MAX_EDGE}px.`,
    };
  }
  return {
    ok: true,
    bytes,
    contentType: sniffed,
    width: dimensions.width,
    height: dimensions.height,
  };
}

export function readCatalogImageDimensions(
  bytes: Buffer,
  contentType: CatalogImageContentType,
): { width: number; height: number } | null {
  if (contentType === "image/png") return readPngSize(bytes);
  if (contentType === "image/gif") return readGifSize(bytes);
  if (contentType === "image/webp") return readWebpSize(bytes);
  if (contentType === "image/jpeg") return readJpegSize(bytes);
  return null;
}

function readPngSize(bytes: Buffer) {
  if (bytes.length < 24) return null;
  if (bytes.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function readGifSize(bytes: Buffer) {
  if (bytes.length < 10) return null;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function readWebpSize(bytes: Buffer) {
  if (bytes.length < 30) return null;
  const kind = bytes.toString("ascii", 12, 16);
  if (kind === "VP8X") {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }
  if (kind === "VP8 " && bytes.length >= 30) {
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  if (kind === "VP8L" && bytes.length >= 25) {
    const bits = bytes.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

function readJpegSize(bytes: Buffer) {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    const size = bytes.readUInt16BE(offset + 2);
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + size;
  }
  return null;
}
