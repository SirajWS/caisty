// apps/cloud-api/src/routes/customers.ts
import type { FastifyInstance } from "fastify";
import { sql, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { customers } from "../db/schema/customers.js";
import { toPublicCustomer } from "../lib/publicCustomer.js";
import { recordInitialOrganizationOwner } from "../lib/employees/organizationOwnership.js";
import {
  createOrganizationWithFinancialDefaults,
  isFinancialOnboardingError,
} from "../lib/organizationOnboarding.js";

type ListQuery = {
  limit?: number;
  offset?: number;
};

type CreateCustomerBody = {
  name: string;
  email?: string | null;
};

export async function registerCustomersRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------------
  // Liste aller Kunden
  // ---------------------------------------------------------------------------
  app.get<{ Querystring: ListQuery }>("/customers", async (request) => {
    const limit = Math.min(request.query.limit ?? 50, 200);
    const offset = request.query.offset ?? 0;

    const rows = await db
      .select()
      .from(customers)
      .limit(limit)
      .offset(offset)
      .orderBy(customers.createdAt);

    const items = rows.map((row) =>
      toPublicCustomer(row as unknown as Record<string, unknown>),
    );

    const [{ value: total }] = await db
      .select({ value: sql<number>`count(*)` })
      .from(customers);

    return {
      items,
      total,
      limit,
      offset,
    };
  });

  // ---------------------------------------------------------------------------
  // Neuen Customer anlegen
  // ---------------------------------------------------------------------------
  app.post<{ Body: CreateCustomerBody }>(
    "/customers",
    async (request, reply) => {
      const user = (request as any).user;
      const isAdmin = !!(user?.adminUserId); // Admin-JWT hat adminUserId
      const orgId = user?.orgId;

      const { name, email } = request.body;

      if (!name || !name.trim()) {
        reply.code(400);
        return { error: "name is required" };
      }

      // Für Admin: Neue Org erstellen für den neuen Customer
      // Für normale User: orgId vom JWT verwenden
      let finalOrgId: string;

      if (isAdmin) {
        // Admin: Erstelle neue Org für den Customer (TAX.1: with its financial
        // configuration, VAT version 2, in one transaction; fails closed).

        // Helper: Slug aus Name generieren
        function makeSlug(name: string): string {
          const base = name
            .toLowerCase()
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40);
          const suffix = Date.now().toString(36).slice(-4);
          return `${base || "org"}-${suffix}`;
        }
        
        const slug = makeSlug(name.trim());
        let newOrg: { id: string } | undefined;
        try {
          ({ org: newOrg } = await createOrganizationWithFinancialDefaults({ name: name.trim(), slug }));
        } catch (err) {
          if (!isFinancialOnboardingError(err)) throw err;
          request.log.error({ code: err.code }, "TAX.1 organization financial configuration unavailable; organization not created");
          reply.code(503);
          return { error: "Organization financial configuration unavailable" };
        }

        if (!newOrg?.id) {
          reply.code(500);
          return { error: "Failed to create organization" };
        }
        
        finalOrgId = newOrg.id;
      } else {
        // Normaler User: orgId vom JWT
        if (!orgId) {
          reply.code(401);
          return { error: "Missing orgId on user" };
        }
        finalOrgId = orgId;
      }

      try {
        const [created] = await db
          .insert(customers)
          .values({
            orgId: finalOrgId as string,
            name: name.trim(),
            email: email?.trim() || "",
            status: "active",
          })
          .returning();

        // EMP.OWNER.1: only a customer created together with a NEW org owns it.
        // Customers added to an existing org are members, never owners.
        if (isAdmin) {
          await recordInitialOrganizationOwner({
            orgId: created?.orgId,
            customerId: created?.id,
            log: request.log,
          });
        }

        reply.code(201);
        return {
          item: toPublicCustomer(created as unknown as Record<string, unknown>),
        };
      } catch (err) {
        console.error("Error creating customer", err);
        reply.code(500);
        return { error: "Failed to create customer" };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Einzelner Kunde (Detailseite)
  // ---------------------------------------------------------------------------
  app.get<{ Params: { id: string } }>(
    "/customers/:id",
    async (request, reply) => {
      const { id } = request.params;

      request.log.info(
        { id, idLength: id?.length ?? 0 },
        "GET /customers/:id called",
      );

      const [item] = await db
        .select()
        .from(customers)
        .where(eq(customers.id, id))
        .limit(1);

      if (!item) {
        request.log.warn({ id }, "Customer not found in GET /customers/:id");
        reply.code(404);
        return { error: "Customer not found" };
      }

      return {
        item: toPublicCustomer(item as unknown as Record<string, unknown>),
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Status ändern (active <-> inactive) – für Trash
  // ---------------------------------------------------------------------------
  app.patch<{ Params: { id: string }; Body: { status: string } }>(
    "/customers/:id/status",
    async (request, reply) => {
      const { id } = request.params;
      const rawStatus = request.body?.status;

      const normalizedStatus =
        typeof rawStatus === "string"
          ? rawStatus.trim().toLowerCase()
          : "";

      request.log.info(
        {
          id,
          idLength: id?.length ?? 0,
          rawStatus,
          normalizedStatus,
          route: "PATCH /customers/:id/status",
        },
        "Status update requested",
      );

      if (!normalizedStatus) {
        request.log.warn(
          { id, rawStatus },
          "Missing or empty status in body",
        );
        reply.code(400);
        return { error: "Status is required and must be a non-empty string" };
      }

      if (!["active", "inactive"].includes(normalizedStatus)) {
        request.log.warn(
          { id, normalizedStatus },
          "Invalid status value",
        );
        reply.code(400);
        return {
          error: "Invalid status",
          allowed: ["active", "inactive"],
        };
      }

      try {
        // 1) Existenz prüfen
        const [existing] = await db
          .select({ id: customers.id, status: customers.status })
          .from(customers)
          .where(eq(customers.id, id))
          .limit(1);

        if (!existing) {
          request.log.warn(
            { id },
            "Customer not found in database for status update",
          );
          reply.code(404);
          return { error: "Customer not found" };
        }

        request.log.info(
          {
            id,
            oldStatus: existing.status,
            newStatus: normalizedStatus,
          },
          "Updating customer status",
        );

        // 2) Update
        const [updated] = await db
          .update(customers)
          .set({ status: normalizedStatus })
          .where(eq(customers.id, id))
          .returning();

        if (!updated) {
          request.log.error(
            { id },
            "Update returned no rows (unexpected)",
          );
          reply.code(500);
          return { error: "Failed to update customer status" };
        }

        request.log.info(
          { id, newStatus: updated.status },
          "Customer status updated successfully",
        );

        return {
          item: toPublicCustomer(updated as unknown as Record<string, unknown>),
        };
      } catch (err) {
        request.log.error(
          { err, id, rawStatus, normalizedStatus },
          "Error updating customer status",
        );
        reply.code(500);
        return { error: "Failed to update customer status" };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Endgültig löschen – nur für Trash (wir entkoppeln Devices vorher)
  // ---------------------------------------------------------------------------
  app.delete<{ Params: { id: string } }>(
    "/customers/:id",
    async (request, reply) => {
      const { id } = request.params;

      request.log.warn(
        { id },
        "DELETE /customers/:id rejected — hard-delete disabled to protect invoices",
      );

      reply.code(403);
      return {
        ok: false,
        error: "customer_delete_disabled",
        message:
          "Hard-delete of customers is disabled so invoices, payments and subscriptions are preserved.",
      };
    },
  );
}
