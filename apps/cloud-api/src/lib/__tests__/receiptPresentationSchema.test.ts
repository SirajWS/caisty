import { describe, expect, it } from "vitest";

import {
  RECEIPT_ASSET_MAX_BYTES,
  canonicalJson,
  parseReceiptAssetDataUrl,
  parseReceiptPresentation,
  receiptAssetDataUrl,
  sha256Hex,
} from "../receiptPresentationSchema.js";
import { validateSyncBatchRequest } from "../../posSync/validateSyncBatch.js";

// 1×1 PNG (same fixture as 049_dryrun_selftest.sql; PostgreSQL computed the same hash).
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_URL = `data:image/png;base64,${PNG_B64}`;
const PNG_SHA = "624fc0a006e31b1610bb226be8b1a87911b9c54a390e789e1f30c2517d64db19";

const FULL = {
  v: 1,
  issuer: {
    brand: "Staging Siraj",
    legalName: "Siraj SARL",
    addressLine1: "12 Rue de Carthage",
    postalCode: "1000",
    city: "Tunis",
    country: "TN",
    phone: "+216 70 000 000",
    vatId: "1234567/A/M/000",
    taxNumber: "TN-42",
  },
  branding: {
    logoSha256: PNG_SHA,
    footerNote: "Merci pour votre visite",
    footerPromoText: "شكرا لزيارتكم",
    footerQrMode: "auto",
    footerQrLink: "https://example.test/receipt",
    footerImageSha256: PNG_SHA,
  },
  station: { code: "k19", name: "Caisse secondaire" },
  queueNumber: 5,
};

describe("RECEIPT.PRESENTATION.CLOUD.1 parseReceiptPresentation", () => {
  it("accepts a full v1 presentation, normalizes the station code and hashes canonical JSON", () => {
    const parsed = parseReceiptPresentation(FULL);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.issuer.vatId).toBe("1234567/A/M/000");
    expect(parsed.value.branding.footerPromoText).toBe("شكرا لزيارتكم");
    expect(parsed.value.station).toEqual({ code: "K19", name: "Caisse secondaire" });
    expect(parsed.value.queueNumber).toBe(5);
    expect(parsed.sha256).toBe(sha256Hex(canonicalJson(parsed.value)));
    // Key order does not change the hash.
    const reordered = parseReceiptPresentation({ queueNumber: 5, station: FULL.station, branding: FULL.branding, issuer: FULL.issuer, v: 1 });
    expect(reordered.ok && reordered.sha256).toBe(parsed.sha256);
  });

  it("drops unknown keys (no seller, no extra data) and accepts an empty presentation", () => {
    const parsed = parseReceiptPresentation({ ...FULL, soldBy: { displayName: "x" }, extra: 1, issuer: { ...FULL.issuer, iban: "x" } });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).not.toHaveProperty("soldBy");
    expect(parsed.value).not.toHaveProperty("extra");
    expect(parsed.value.issuer).not.toHaveProperty("iban");
    expect(parseReceiptPresentation({ v: 1 })).toMatchObject({ ok: true, value: { v: 1, issuer: {}, branding: {} } });
  });

  it.each([
    ["not an object", null, "not_object"],
    ["array", [1], "not_object"],
    ["unknown version", { ...FULL, v: 2 }, "unsupported_version"],
    ["money key at top level", { ...FULL, grossCents: 2700 }, "money_field"],
    ["nested money key", { ...FULL, issuer: { ...FULL.issuer, totals: { net: 1 } } }, "money_field"],
    ["tax key", { ...FULL, tax: 5 }, "money_field"],
    ["issuer field too long", { ...FULL, issuer: { brand: "x".repeat(201) } }, "issuer_brand_invalid"],
    ["issuer control character", { ...FULL, issuer: { brand: "a\u0007b" } }, "issuer_brand_invalid"],
    ["issuer number", { ...FULL, issuer: { vatId: 123 } }, "issuer_vatId_invalid"],
    ["logo ref not hex", { ...FULL, branding: { logoSha256: "Z".repeat(64) } }, "logoSha256_invalid"],
    ["logo ref upper case", { ...FULL, branding: { logoSha256: PNG_SHA.toUpperCase() } }, "logoSha256_invalid"],
    ["footer note too long", { ...FULL, branding: { footerNote: "x".repeat(501) } }, "footerNote_invalid"],
    ["qr mode unknown", { ...FULL, branding: { footerQrMode: "custom" } }, "footerQrMode_invalid"],
    ["javascript link", { ...FULL, branding: { footerQrLink: "javascript:alert(1)" } }, "footerQrLink_invalid"],
    ["station code with space", { ...FULL, station: { code: "K 19" } }, "station_code_invalid"],
    ["station name too long", { ...FULL, station: { name: "x".repeat(81) } }, "station_name_invalid"],
    ["queue negative", { ...FULL, queueNumber: -1 }, "queueNumber_invalid"],
    ["queue fractional", { ...FULL, queueNumber: 1.5 }, "queueNumber_invalid"],
    ["queue too large", { ...FULL, queueNumber: 100000 }, "queueNumber_invalid"],
  ])("rejects %s", (_label, raw, reason) => {
    expect(parseReceiptPresentation(raw)).toEqual({ ok: false, reason });
  });

  it("accepts a zero-padded queue string and an absent queue", () => {
    const parsed = parseReceiptPresentation({ ...FULL, queueNumber: "005" });
    expect(parsed.ok && parsed.value.queueNumber).toBe(5);
    const { queueNumber: _q, ...withoutQueue } = FULL;
    const absent = parseReceiptPresentation(withoutQueue);
    expect(absent.ok && "queueNumber" in absent.value).toBe(false);
  });
});

describe("RECEIPT.PRESENTATION.CLOUD.1 parseReceiptAssetDataUrl", () => {
  it("accepts a canonical PNG data URL whose SHA-256 is the reference", () => {
    expect(sha256Hex(PNG_URL)).toBe(PNG_SHA);
    const parsed = parseReceiptAssetDataUrl(PNG_URL, PNG_SHA);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mimeType).toBe("image/png");
    expect(receiptAssetDataUrl(parsed.mimeType, parsed.bytes)).toBe(PNG_URL);
  });

  it("refuses a hash mismatch, SVG, non-canonical base64, wrong magic bytes and oversize images", () => {
    expect(parseReceiptAssetDataUrl(PNG_URL, "e".repeat(64))).toEqual({ ok: false, reason: "sha256_mismatch" });
    expect(parseReceiptAssetDataUrl(PNG_URL, "bad")).toEqual({ ok: false, reason: "sha256_invalid" });
    const svg = "data:image/svg+xml;base64,PHN2Zy8+";
    expect(parseReceiptAssetDataUrl(svg, sha256Hex(svg))).toEqual({ ok: false, reason: "data_url_not_canonical" });
    const spaced = `data:image/png;base64,${PNG_B64.slice(0, 10)}\n${PNG_B64.slice(10)}`;
    expect(parseReceiptAssetDataUrl(spaced, sha256Hex(spaced))).toMatchObject({ ok: false, reason: "data_url_not_canonical" });
    const disguised = `data:image/jpeg;base64,${PNG_B64}`;
    expect(parseReceiptAssetDataUrl(disguised, sha256Hex(disguised))).toEqual({ ok: false, reason: "content_type_mismatch" });
    const big = Buffer.alloc(RECEIPT_ASSET_MAX_BYTES + 1);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(big);
    const bigUrl = receiptAssetDataUrl("image/png", big);
    expect(parseReceiptAssetDataUrl(bigUrl, sha256Hex(bigUrl))).toEqual({ ok: false, reason: "too_large" });
    expect(parseReceiptAssetDataUrl(undefined, PNG_SHA)).toEqual({ ok: false, reason: "data_url_missing" });
  });
});

describe("RECEIPT.PRESENTATION.CLOUD.1 sync validation", () => {
  const receipt = (eventId: string, extra: Record<string, unknown>) => ({
    eventId,
    type: "receipt",
    payload: {
      localReceiptId: `rcpt-${eventId.slice(0, 4)}`,
      netCents: 21870,
      taxCents: 5130,
      grossCents: 27000,
      soldAt: "2026-12-07T10:00:00.000Z",
      ...extra,
    },
  });
  const batch = (events: unknown[]) =>
    validateSyncBatchRequest({
      deviceId: "00000000-0000-0000-0000-000000000099",
      licenseKey: "CSTY-TEST",
      batch: { batchId: "11111111-1111-4111-8111-111111111111", sequence: 1 },
      events,
    });

  it("keeps a valid presentation with its hash; an invalid one is marked rejected and the sale is kept with unchanged totals", () => {
    const result = batch([
      receipt("22222222-2222-4222-8222-222222222222", { presentation: FULL }),
      receipt("33333333-3333-4333-8333-333333333333", { presentation: { ...FULL, grossCents: 1 } }),
      receipt("44444444-4444-4444-8444-444444444444", {}),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [valid, invalid, none] = result.request.events.map((e) => e.payload as Record<string, unknown>);
    expect((valid.presentation as { issuer: { brand: string } }).issuer.brand).toBe("Staging Siraj");
    expect(valid.presentationSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(invalid).not.toHaveProperty("presentation");
    expect(invalid.presentationRejected).toBe("money_field");
    expect(none).not.toHaveProperty("presentation");
    expect(none).not.toHaveProperty("presentationRejected");
    for (const p of [valid, invalid, none]) {
      expect([p.netCents, p.taxCents, p.grossCents]).toEqual([21870, 5130, 27000]);
    }
  });
});
