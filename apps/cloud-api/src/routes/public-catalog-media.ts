import type { FastifyInstance } from "fastify";

import { loadPublicCatalogImage } from "../lib/catalogImageService.js";

export async function registerPublicCatalogMediaRoutes(app: FastifyInstance) {
  app.get<{ Params: { imageId: string } }>(
    "/public/catalog-media/:imageId",
    async (request, reply) => {
      const image = await loadPublicCatalogImage(request.params.imageId);
      if (!image) {
        reply.code(404);
        return { ok: false, error: "not_found" };
      }
      return reply
        .header("Content-Type", image.contentType)
        .header("Cache-Control", "public, max-age=86400")
        .send(image.bytes);
    },
  );
}
