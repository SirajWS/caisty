import type { FastifyInstance, FastifyRequest } from "fastify";

import { requireMerchantOwner } from "../lib/employees/merchantOwnerAuth.js";
import { formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";
import {
  loadReceiptBranding,
  parseReceiptBrandingSave,
  receiptBrandingStorageAvailable,
  saveReceiptBranding,
} from "../lib/receiptBranding.js";
import { parseReceiptAssetDataUrl, storeReceiptAssetOnce } from "../lib/receiptPresentation.js";

/**
 * RECEIPT.BRANDING.CLOUD.1 — organization receipt branding.
 *
 * Portal (organization owner only, EMP.OWNER.1 `requireMerchantOwner`: the
 * customer is reloaded and checked against organization_owners on every
 * call): read, save a new version, upload an image into the 049 asset store.
 * POS (device + licence auth): read the current branding; images are fetched
 * through the existing `/pos/receipt-assets/:sha256`.
 * The organization always comes from authentication, never from the request.
 */

async function requireOwner(request: FastifyRequest, reply: { code: (n: number) => unknown }) {
  const owner = await requireMerchantOwner({ authorization: request.headers.authorization });
  if (!owner.ok) {
    reply.code(owner.statusCode);
    return { ok: false as const, body: { ok: false, code: owner.code, message: owner.message } };
  }
  return { ok: true as const, actor: owner.actor };
}

const UNAVAILABLE = { ok: false, code: "storage_unavailable" } as const;

export async function registerReceiptBrandingRoutes(app: FastifyInstance) {
  app.get("/portal/receipt-branding", async (request, reply) => {
    const owner = await requireOwner(request, reply);
    if (!owner.ok) return owner.body;
    const branding = await loadReceiptBranding(owner.actor.orgId);
    if (!branding) {
      reply.code(503);
      return UNAVAILABLE;
    }
    return { ok: true, branding };
  });

  app.put("/portal/receipt-branding", async (request, reply) => {
    const owner = await requireOwner(request, reply);
    if (!owner.ok) return owner.body;
    const parsed = parseReceiptBrandingSave(request.body);
    if (!parsed.ok) {
      reply.code(400);
      return { ok: false, code: "invalid_branding", field: parsed.field, reason: parsed.reason };
    }
    const result = await saveReceiptBranding({
      orgId: owner.actor.orgId,
      customerId: owner.actor.customerId,
      expectedVersion: parsed.expectedVersion,
      value: parsed.value,
    });
    if (result.ok) return { ok: true, branding: result.branding };
    if (result.code === "unavailable") {
      reply.code(503);
      return UNAVAILABLE;
    }
    if (result.code === "version_conflict") {
      reply.code(409);
      return { ok: false, code: "version_conflict", current: result.current };
    }
    reply.code(400);
    return { ok: false, code: "asset_not_found", missing: result.missing };
  });

  /** Image upload (logo / footer QR image), already optimized by the Portal. */
  app.post("/portal/receipt-branding/assets", { bodyLimit: 800 * 1024 }, async (request, reply) => {
    const owner = await requireOwner(request, reply);
    if (!owner.ok) return owner.body;
    if (!(await receiptBrandingStorageAvailable())) {
      reply.code(503);
      return UNAVAILABLE;
    }
    const body = (request.body || {}) as { sha256?: unknown; dataUrl?: unknown };
    const parsed = parseReceiptAssetDataUrl(body.dataUrl, typeof body.sha256 === "string" ? body.sha256 : "");
    if (!parsed.ok) {
      reply.code(400);
      return { ok: false, code: "invalid_asset", reason: parsed.reason };
    }
    const outcome = await storeReceiptAssetOnce({ orgId: owner.actor.orgId, deviceId: null, asset: parsed });
    if (outcome === "unavailable") {
      reply.code(503);
      return UNAVAILABLE;
    }
    return { ok: true, status: outcome, sha256: parsed.sha256, byteSize: parsed.bytes.length, mimeType: parsed.mimeType };
  });

  app.get("/pos/receipt-branding", async (request, reply) => {
    const auth = await authenticatePosDeviceRequest(request as Parameters<typeof authenticatePosDeviceRequest>[0], true);
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }
    const branding = await loadReceiptBranding(auth.context.orgId);
    if (!branding) {
      reply.code(503);
      return UNAVAILABLE;
    }
    reply.header("Cache-Control", "no-store");
    return { ok: true, branding };
  });
}
