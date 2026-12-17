// apps/cloud-api/src/routes/portal-trial-license.ts
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { customers } from "../db/schema/customers.js";
import { licenses } from "../db/schema/licenses.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import { notificationService } from "../billing/NotificationService.js";
import { generateLicenseKey } from "../lib/licenseKey.js";
import { hasUsablePaidLicenseForCustomer } from "../lib/hasUsablePaidLicense.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import {
  insertSelfServiceTrialLifecycle,
  isSelfServiceLifecycleTrialEnabled,
  subscriptionLifecycleStorageReady,
} from "../lib/orgSubscriptionLifecycle.js";

import { TRIAL_DAYS } from "../lib/subscriptionLifecycle.js";

type PortalJwtPayload = {
  orgId?: string;
  customerId?: string;
  // ggf. weitere Felder
  [key: string]: any;
};

function getPortalAuth(request: FastifyRequest): PortalJwtPayload {
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    throw new Error("Missing portal token");
  }
  const token = auth.slice("Bearer ".length);
  return verifyPortalToken(token) as PortalJwtPayload;
}

export async function registerPortalTrialLicenseRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------------
  // Einmalige Trial-Lizenz aus dem Kundenportal anlegen
  // POST /portal/trial-license
  // ---------------------------------------------------------------------------
  app.post("/portal/trial-license", async (request, reply) => {
    let payload: PortalJwtPayload;

    // Portal-JWT prüfen
    try {
      payload = getPortalAuth(request);
    } catch (err) {
      reply.code(401);
      return {
        ok: false,
        reason: "unauthenticated",
        message: "Missing or invalid portal token.",
      };
    }

    const orgId = payload.orgId;
    const customerId = payload.customerId;

    if (!orgId || !customerId) {
      reply.code(400);
      return {
        ok: false,
        reason: "missing_customer",
        message:
          "Für die Testlizenz werden Konto-Informationen (orgId, customerId) benötigt.",
      };
    }

    try {
      // 1) Hat dieses Konto schon eine Trial-Lizenz?
      const existingTrial = await db
        .select({ id: licenses.id })
        .from(licenses)
        .where(
          and(
            eq(licenses.orgId, orgId),
            eq(licenses.customerId, customerId),
            eq(licenses.plan, "trial"),
          ),
        )
        .limit(1);

      if (existingTrial.length > 0) {
        reply.code(409);
        return {
          ok: false,
          reason: "trial_already_used",
          message: "Für dieses Konto wurde bereits eine Testlizenz angelegt.",
        };
      }

      // 2) Gültige Starter-/Pro-Lizenz? (gleiche Regel wie Portal-Checkout — nicht nur "status active")
      const hasPaid = await hasUsablePaidLicenseForCustomer(String(customerId));
      if (hasPaid) {
        reply.code(409);
        return {
          ok: false,
          reason: "active_plan_exists",
          message:
            "Für dieses Konto existiert bereits eine gültige Starter- oder Pro-Lizenz.",
        };
      }

      // WAVE2-A: Free Trial (TRIAL_DAYS) via the subscription lifecycle (058), only
      // when CAISTY_SUBSCRIPTION_LIFECYCLE=on. The lifecycle (enforced) decides
      // when new sales stop; the licence gets no valid_until, so an ended trial
      // never hard-locks the register or pauses sync of completed sales.
      // Switch on but lifecycle storage missing/unreadable → refuse (no silent
      // fallback to the legacy short trial).
      if (isSelfServiceLifecycleTrialEnabled()) {
        const ready = await subscriptionLifecycleStorageReady();
        if (ready !== true) {
          reply.code(503);
          return {
            ok: false,
            reason: "trial_unavailable",
            message: "The free trial is temporarily unavailable.",
          };
        }
        const outcome = await db.transaction(async (tx) => {
          const lifecycle = await insertSelfServiceTrialLifecycle(
            (q) => tx.execute(q),
            String(orgId),
          );
          if (lifecycle === "exists") return { exists: true as const };
          const [row] = await tx
            .insert(licenses)
            .values({
              orgId,
              customerId,
              subscriptionId: null,
              key: generateLicenseKey("CSTY"),
              plan: "trial",
              maxDevices: 1,
              status: "active",
              validFrom: new Date(),
              validUntil: null,
            })
            .returning();
          await tx.insert(licenseEvents).values({
            orgId,
            licenseId: row.id,
            type: "created",
            metadata: { source: "portal_trial", customerId, lifecycle: `trial_${TRIAL_DAYS}_days` },
          });
          return { exists: false as const, license: row };
        });
        if (outcome.exists) {
          reply.code(409);
          return {
            ok: false,
            reason: "trial_already_used",
            message: "Für dieses Konto wurde bereits eine Testlizenz angelegt.",
          };
        }
        const [lcCustomer] = await db
          .select()
          .from(customers)
          .where(eq(customers.id, customerId))
          .limit(1);
        await notificationService.notifyTrialLicenseCreated({
          orgId,
          customerId,
          customerName: lcCustomer?.name || lcCustomer?.email || undefined,
          licenseId: outcome.license.id,
          licenseKey: outcome.license.key,
        });
        reply.code(201);
        return { ok: true, license: outcome.license };
      }

      // 3) Trial-Lizenz anlegen (legacy path, unchanged)
      const now = new Date();
      const validFrom = now;
      const validUntil = new Date(
        now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000,
      );

      const key = generateLicenseKey("CSTY");

      const [created] = await db
        .insert(licenses)
        .values({
          orgId,
          customerId,
          subscriptionId: null,
          key,
          plan: "trial",
          maxDevices: 1,
          status: "active",
          validFrom,
          validUntil,
        })
        .returning();

      // Event protokollieren
      await db.insert(licenseEvents).values({
        orgId,
        licenseId: created.id,
        type: "created",
        metadata: {
          source: "portal_trial",
          customerId,
        },
      });

      // Customer-Name für Notification holen
      const [customer] = await db
        .select()
        .from(customers)
        .where(eq(customers.id, customerId))
        .limit(1);

      // Notification für Admin
      await notificationService.notifyTrialLicenseCreated({
        orgId,
        customerId,
        customerName: customer?.name || customer?.email || undefined,
        licenseId: created.id,
        licenseKey: created.key,
      });

      reply.code(201);
      return {
        ok: true,
        license: created,
      };
    } catch (err) {
      request.log.error({ err }, "Error creating portal trial license");
      reply.code(500);
      return {
        ok: false,
        message: "Testlizenz konnte nicht erstellt werden.",
      };
    }
  });
}
