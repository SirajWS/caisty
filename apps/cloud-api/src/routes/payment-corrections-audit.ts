/**
 * WAVE2-B — read-only audit trail of payment-method corrections.
 *   GET /admin/orgs/:orgId/payment-corrections   platform superadmin; newest first, max 200.
 * No write route exists. Payment rows and receipts are never touched.
 */
import type { FastifyInstance } from "fastify";

import { assertPlatformSuperadmin } from "../lib/platformAdminAuth.js";
import { listPaymentCorrectionAudit } from "../lib/paymentCorrectionAudit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerPaymentCorrectionAuditRoutes(app: FastifyInstance) {
  app.get("/admin/orgs/:orgId/payment-corrections", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    if (!UUID.test(orgId)) {
      reply.code(400);
      return { ok: false, code: "invalid_org_id" };
    }
    const q = request.query as { limit?: string };
    const items = await listPaymentCorrectionAudit(orgId, q.limit ? Number(q.limit) : 100);
    reply.header("Cache-Control", "no-store");
    return { ok: true, items };
  });
}
