import type { FastifyInstance, FastifyRequest } from "fastify";

import { formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import {
  existingReceiptAssets,
  loadReceiptAsset,
  parseReceiptAssetDataUrl,
  receiptPresentationStorageAvailable,
  storeReceiptAssetOnce,
} from "../lib/receiptPresentation.js";

/**
 * RECEIPT.PRESENTATION.CLOUD.1 — logo / footer images referenced by receipt
 * presentations. Content-addressed per organization (SHA-256 of the canonical
 * data URL); the organization always comes from the authenticated device or
 * portal token, never from the request. Stored once, never replaced.
 */
const SHA256_HEX = /^[0-9a-f]{64}$/;
const IMMUTABLE = "private, max-age=31536000, immutable";

async function requireDevice(request: FastifyRequest, reply: { code: (n: number) => unknown }) {
  const auth = await authenticatePosDeviceRequest(request as Parameters<typeof authenticatePosDeviceRequest>[0], true);
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { ok: false as const, failure: formatPosDeviceAuthFailure(auth) };
  }
  return { ok: true as const, auth: auth.context };
}

function portalOrgId(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  try {
    const payload = verifyPortalToken(header.slice("Bearer ".length)) as { orgId?: string };
    return typeof payload?.orgId === "string" ? payload.orgId : null;
  } catch {
    return null;
  }
}

export async function registerReceiptAssetRoutes(app: FastifyInstance) {
  /** Which references this organization already holds (upload only the rest). */
  app.post("/pos/receipt-assets/check", async (request, reply) => {
    const auth = await requireDevice(request, reply);
    if (!auth.ok) return auth.failure;
    const body = (request.body || {}) as { sha256?: unknown };
    const list = Array.isArray(body.sha256) ? body.sha256.filter((s): s is string => typeof s === "string").slice(0, 10) : [];
    if (!(await receiptPresentationStorageAvailable())) {
      reply.code(503);
      return { ok: false, code: "storage_unavailable" };
    }
    const present = await existingReceiptAssets(auth.auth.orgId, list);
    return { ok: true, present: [...present] };
  });

  app.post(
    "/pos/receipt-assets",
    { bodyLimit: 800 * 1024 },
    async (request, reply) => {
      const auth = await requireDevice(request, reply);
      if (!auth.ok) return auth.failure;
      const body = (request.body || {}) as { sha256?: unknown; dataUrl?: unknown };
      const claimed = typeof body.sha256 === "string" ? body.sha256 : "";
      const parsed = parseReceiptAssetDataUrl(body.dataUrl, claimed);
      if (!parsed.ok) {
        reply.code(400);
        return { ok: false, code: "invalid_asset", reason: parsed.reason };
      }
      const outcome = await storeReceiptAssetOnce({
        orgId: auth.auth.orgId,
        deviceId: auth.auth.deviceId,
        asset: parsed,
      });
      if (outcome === "unavailable") {
        reply.code(503);
        return { ok: false, code: "storage_unavailable" };
      }
      return { ok: true, status: outcome, sha256: parsed.sha256 };
    },
  );

  app.get("/pos/receipt-assets/:sha256", async (request, reply) => {
    const auth = await requireDevice(request, reply);
    if (!auth.ok) return auth.failure;
    const { sha256 } = request.params as { sha256: string };
    if (!SHA256_HEX.test(String(sha256))) {
      reply.code(400);
      return { ok: false, code: "invalid_sha256" };
    }
    const dataUrl = await loadReceiptAsset(auth.auth.orgId, sha256);
    if (!dataUrl) {
      reply.code(404);
      return { ok: false, code: "asset_not_found" };
    }
    reply.header("Cache-Control", IMMUTABLE);
    return { ok: true, sha256, dataUrl };
  });

  app.get("/portal/receipt-assets/:sha256", async (request, reply) => {
    const orgId = portalOrgId(request);
    if (!orgId) {
      reply.code(401);
      return { message: "Invalid or missing portal token" };
    }
    const { sha256 } = request.params as { sha256: string };
    if (!SHA256_HEX.test(String(sha256))) {
      reply.code(400);
      return { ok: false, code: "invalid_sha256" };
    }
    const dataUrl = await loadReceiptAsset(orgId, sha256);
    if (!dataUrl) {
      reply.code(404);
      return { ok: false, code: "asset_not_found" };
    }
    reply.header("Cache-Control", IMMUTABLE);
    return { ok: true, sha256, dataUrl };
  });
}
