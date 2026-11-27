import type { FastifyInstance } from "fastify";

import { storePosCatalogImage } from "../lib/catalogImageService.js";
import {
  assertCatalogGrantMatchesDevice,
  extractCatalogGrantToken,
  verifyCatalogGrant,
} from "../lib/catalogGrant.js";
import { assertCatalogGrantAccount } from "../lib/posCatalogGrantService.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";
import {
  linkPosCatalogProduct,
  updateMappedPosCatalogProduct,
  upsertPosCatalogProduct,
} from "../lib/posCatalogWriteService.js";

function grantHttpStatus(code: string) {
  return code === "GRANT_MISSING" || code === "GRANT_EXPIRED" ? 401 : 403;
}

async function requireCatalogWrite(request: {
  body: unknown;
  headers: { authorization?: string };
}, reply: { code: (n: number) => unknown }) {
  const body = (request.body || {}) as {
    deviceId?: string;
    licenseKey?: string;
  };

  const auth = await authenticatePosDevice({
    deviceId: body.deviceId,
    licenseKey: body.licenseKey,
  });
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { ok: false as const, failure: formatPosDeviceAuthFailure(auth) };
  }

  const grantToken = extractCatalogGrantToken({
    headers: request.headers,
  });
  const grant = verifyCatalogGrant(grantToken);
  if (!grant.ok) {
    reply.code(grantHttpStatus(grant.code));
    return {
      ok: false as const,
      failure: { ok: false, code: grant.code, error: grant.code, message: grant.message },
    };
  }

  const bound = assertCatalogGrantMatchesDevice(grant.payload, {
    orgId: auth.context.orgId,
    deviceId: auth.context.deviceId,
  });
  if (!bound.ok) {
    reply.code(403);
    return {
      ok: false as const,
      failure: { ok: false, code: bound.code, error: bound.code, message: bound.message },
    };
  }

  const live = await assertCatalogGrantAccount(grant.payload);
  if (!live.ok) {
    reply.code(live.statusCode);
    return {
      ok: false as const,
      failure: { ok: false, code: live.code, error: live.code, message: live.message },
    };
  }

  return { ok: true as const, auth: auth.context };
}

function mapWriteFailure(reply: { code: (n: number) => unknown }, result: { code: string; message: string; field?: string }) {
  const status =
    result.code === "PRODUCT_NOT_FOUND" || result.code === "CATEGORY_NOT_FOUND"
      ? 404
      : result.code === "STALE_UPDATE" ||
          result.code === "SOURCE_CONFLICT" ||
          result.code === "PRODUCT_DELETED"
        ? 409
        : result.code === "forbidden_field"
          ? 403
          : 422;
  reply.code(status);
  return { ok: false, code: result.code, message: result.message, ...(result.field ? { field: result.field } : {}) };
}

export async function registerPosCatalogWriteRoutes(app: FastifyInstance) {
  app.post("/pos/catalog/products", async (request, reply) => {
    const gate = await requireCatalogWrite(request, reply);
    if (!gate.ok) return gate.failure;
    try {
      const result = await upsertPosCatalogProduct(
        gate.auth,
        (request.body || {}) as Record<string, unknown>,
      );
      if (!result.ok) return mapWriteFailure(reply, result);
      reply.code(201);
      return { ok: true, product: result.data };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /pos/catalog/products failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.post("/pos/catalog/products/link", async (request, reply) => {
    const gate = await requireCatalogWrite(request, reply);
    if (!gate.ok) return gate.failure;
    try {
      const result = await linkPosCatalogProduct(
        gate.auth,
        (request.body || {}) as Record<string, unknown>,
      );
      if (!result.ok) return mapWriteFailure(reply, result);
      return { ok: true, product: result.data };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /pos/catalog/products/link failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.post<{ Params: { productId: string } }>(
    "/pos/catalog/products/:productId",
    async (request, reply) => {
      const gate = await requireCatalogWrite(request, reply);
      if (!gate.ok) return gate.failure;
      try {
        const result = await updateMappedPosCatalogProduct(
          gate.auth,
          request.params.productId,
          (request.body || {}) as Record<string, unknown>,
        );
        if (!result.ok) return mapWriteFailure(reply, result);
        return { ok: true, product: result.data };
      } catch (err: unknown) {
        request.log.error({ err }, "POST /pos/catalog/products/:productId failed");
        reply.code(500);
        return { ok: false, error: "server_error" };
      }
    },
  );

  app.post("/pos/catalog/images", async (request, reply) => {
    const gate = await requireCatalogWrite(request, reply);
    if (!gate.ok) return gate.failure;
    try {
      const body = (request.body || {}) as Record<string, unknown>;
      const stored = await storePosCatalogImage({
        orgId: gate.auth.orgId,
        productId: typeof body.productId === "string" ? body.productId : null,
        dataUrl: body.dataUrl,
        bytesBase64: body.bytesBase64,
      });
      if (!stored.ok) {
        reply.code(422);
        return { ok: false, code: stored.code, message: stored.message };
      }
      reply.code(201);
      return { ok: true, image: stored.data };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /pos/catalog/images failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });
}
