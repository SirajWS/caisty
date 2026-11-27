import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  createCatalogCategory,
  createCatalogProduct,
  deleteCatalogProduct,
  getCatalogProduct,
  listCatalogCategories,
  listCatalogProducts,
  setCatalogProductStatus,
  updateCatalogCategory,
  updateCatalogProduct,
  type CatalogFailure,
} from "../lib/catalogProductService.js";
import { rejectBodyOrgId } from "../lib/catalogProductValidation.js";
import { verifyPortalToken } from "../lib/portalJwt.js";

interface PortalJwtPayload {
  customerId: string;
  orgId: string;
}

function getPortalAuth(request: FastifyRequest): PortalJwtPayload {
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    throw new Error("Missing portal token");
  }
  const token = auth.slice("Bearer ".length);
  return verifyPortalToken(token) as PortalJwtPayload;
}

function portalActor(payload: PortalJwtPayload) {
  return { customerId: payload.customerId, orgId: payload.orgId };
}

function mapFailure(reply: FastifyReply, result: CatalogFailure) {
  const status =
    result.code === "PRODUCT_NOT_FOUND" || result.code === "CATEGORY_NOT_FOUND"
      ? 404
      : result.code === "CATEGORY_NAME_CONFLICT" ||
          result.code === "PRODUCT_DELETED" ||
          result.code === "STALE_UPDATE"
        ? 409
        : result.code === "forbidden_field" ||
            result.code === "DEVICE_NOT_FOUND" ||
            result.code === "DEVICE_NOT_ASSIGNABLE"
          ? 403
          : 422;
  reply.code(status);
  return {
    ok: false,
    code: result.code,
    message: result.message,
    ...(result.field ? { field: result.field } : {}),
  };
}

function forbidOrgId(body: unknown, reply: FastifyReply) {
  const key = rejectBodyOrgId(body);
  if (!key) return null;
  reply.code(403);
  return {
    ok: false,
    code: "forbidden_field",
    message: "orgId cannot be supplied by the client.",
    field: key,
  };
}

export async function registerPortalProductRoutes(app: FastifyInstance) {
  app.get("/portal/product-categories", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { ok: false, message: "Invalid or missing portal token" };
    }
    try {
      const categories = await listCatalogCategories(portalActor(payload));
      return { ok: true, categories };
    } catch (err) {
      request.log.error({ err }, "GET /portal/product-categories failed");
      reply.code(500);
      return { ok: false, message: "Failed to load categories." };
    }
  });

  app.post("/portal/product-categories", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { ok: false, message: "Invalid or missing portal token" };
    }
    const forbidden = forbidOrgId(request.body, reply);
    if (forbidden) return forbidden;
    try {
      const result = await createCatalogCategory(
        portalActor(payload),
        (request.body ?? {}) as { name?: unknown },
      );
      if (!result.ok) return mapFailure(reply, result);
      reply.code(201);
      return { ok: true, category: result.data };
    } catch (err) {
      request.log.error({ err }, "POST /portal/product-categories failed");
      reply.code(500);
      return { ok: false, message: "Failed to create category." };
    }
  });

  app.patch<{ Params: { id: string } }>(
    "/portal/product-categories/:id",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      const forbidden = forbidOrgId(request.body, reply);
      if (forbidden) return forbidden;
      try {
        const result = await updateCatalogCategory(
          portalActor(payload),
          request.params.id,
          (request.body ?? {}) as { name?: unknown },
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, category: result.data };
      } catch (err) {
        request.log.error({ err }, "PATCH /portal/product-categories/:id failed");
        reply.code(500);
        return { ok: false, message: "Failed to update category." };
      }
    },
  );

  app.get("/portal/products", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { ok: false, message: "Invalid or missing portal token" };
    }
    try {
      const query = request.query as { status?: unknown };
      const result = await listCatalogProducts(portalActor(payload), {
        status: query?.status,
      });
      if (!result.ok) return mapFailure(reply, result);
      return { ok: true, products: result.data };
    } catch (err) {
      request.log.error({ err }, "GET /portal/products failed");
      reply.code(500);
      return { ok: false, message: "Failed to load products." };
    }
  });

  app.get<{ Params: { id: string } }>(
    "/portal/products/:id",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      try {
        const result = await getCatalogProduct(
          portalActor(payload),
          request.params.id,
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, product: result.data };
      } catch (err) {
        request.log.error({ err }, "GET /portal/products/:id failed");
        reply.code(500);
        return { ok: false, message: "Failed to load product." };
      }
    },
  );

  app.post("/portal/products", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { ok: false, message: "Invalid or missing portal token" };
    }
    const forbidden = forbidOrgId(request.body, reply);
    if (forbidden) return forbidden;
    try {
      const result = await createCatalogProduct(
        portalActor(payload),
        (request.body ?? {}) as Record<string, unknown>,
      );
      if (!result.ok) return mapFailure(reply, result);
      reply.code(201);
      return { ok: true, product: result.data };
    } catch (err) {
      request.log.error({ err }, "POST /portal/products failed");
      reply.code(500);
      return { ok: false, message: "Failed to create product." };
    }
  });

  app.patch<{ Params: { id: string } }>(
    "/portal/products/:id",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      const forbidden = forbidOrgId(request.body, reply);
      if (forbidden) return forbidden;
      try {
        const result = await updateCatalogProduct(
          portalActor(payload),
          request.params.id,
          (request.body ?? {}) as Record<string, unknown>,
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, product: result.data };
      } catch (err) {
        request.log.error({ err }, "PATCH /portal/products/:id failed");
        reply.code(500);
        return { ok: false, message: "Failed to update product." };
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    "/portal/products/:id/activate",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      try {
        const result = await setCatalogProductStatus(
          portalActor(payload),
          request.params.id,
          "active",
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, product: result.data };
      } catch (err) {
        request.log.error({ err }, "POST /portal/products/:id/activate failed");
        reply.code(500);
        return { ok: false, message: "Failed to activate product." };
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    "/portal/products/:id/deactivate",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      try {
        const result = await setCatalogProductStatus(
          portalActor(payload),
          request.params.id,
          "inactive",
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, product: result.data };
      } catch (err) {
        request.log.error({ err }, "POST /portal/products/:id/deactivate failed");
        reply.code(500);
        return { ok: false, message: "Failed to deactivate product." };
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/portal/products/:id",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { ok: false, message: "Invalid or missing portal token" };
      }
      try {
        const result = await deleteCatalogProduct(
          portalActor(payload),
          request.params.id,
        );
        if (!result.ok) return mapFailure(reply, result);
        return { ok: true, deleted: true, product: result.data };
      } catch (err) {
        request.log.error({ err }, "DELETE /portal/products/:id failed");
        reply.code(500);
        return { ok: false, message: "Failed to delete product." };
      }
    },
  );
}
