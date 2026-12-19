import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { addMonths } from "date-fns";
import { db } from "../db/client.js";
import { licenses } from "../db/schema/licenses.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import { subscriptions } from "../db/schema/subscriptions.js";
import { generateLicenseKey } from "./licenseKey.js";
import { maxLicenseValidUntil } from "./licenseGrantGuard.js";
import { maxDevicesForPlan } from "../config/licensePlans.js";

export type PaidLicensePaymentSource =
  | "portal_payment"
  | "stripe_webhook"
  | "paypal_webhook";

type PaidPlan = "starter" | "pro" | "business";
type LicenseRow = typeof licenses.$inferSelect;

/** Audit event written when a trial licence is upgraded in place (CLOUD.01D.2). */
export const TRIAL_CONVERTED_EVENT = "trial_converted";
/** Audit event written when a paid licence moves to another plan/subscription in place. */
export const PLAN_CONVERTED_EVENT = "plan_converted";

const PLAN_RANK: Record<string, number> = { trial: 0, starter: 1, pro: 2, business: 3 };
const rank = (plan: string | null | undefined) => PLAN_RANK[String(plan ?? "").toLowerCase()] ?? -1;
const statusOf = (l: LicenseRow) => String(l.status ?? "").toLowerCase();
const validUntilMs = (l: LicenseRow) => (l.validUntil ? new Date(l.validUntil as Date).getTime() : 0);

/**
 * After a successful Starter/Pro/Business payment, make exactly one active,
 * subscription-backed paid licence the customer's entitlement.
 *
 * CLOUD.01D.2 (R1): licences are converted IN PLACE whenever possible, so the licence
 * id and key — and with them every bound register, its station code, approval,
 * employee assignments, pending requests and history — stay valid:
 *   1. a licence already attached to this subscription → idempotent (renewals extend validUntil);
 *   2. a higher-tier active subscription-backed licence exists → unchanged (existing
 *      downgrade policy; in-subscription plan changes are handled by processStripePaidInvoice);
 *   3. an active subscription-backed paid licence of the same or a lower tier in the same
 *      organization → plan, subscription, seat cap and validity updated in place
 *      ("plan_converted"); its previous subscription is cancelled;
 *   4. the customer's trial licence in this organization (active or expired; never revoked
 *      or blocked) → upgraded in place ("trial_converted");
 *   5. otherwise a new licence is issued (previous behaviour).
 * Manual grants (no subscription) are never touched.
 *
 * Everything runs in one transaction under a per-customer advisory lock: concurrent or
 * repeated payment events serialize, and a failure leaves no partial licence or
 * subscription change. The call is idempotent, so callers may simply retry.
 */
export async function ensurePaidLicenseAfterSuccessfulPayment(params: {
  orgId: string;
  customerId: string;
  subscriptionId: string;
  invoiceId: string;
  source: PaidLicensePaymentSource;
  sessionId?: string;
  orderId?: string;
  /** When set, existing subscription-backed license is extended (renewals). */
  periodEnd?: Date;
}): Promise<string | undefined> {
  const { orgId, customerId, subscriptionId, invoiceId, source, sessionId, orderId, periodEnd } = params;

  const cid = String(customerId).trim();
  const sid = String(subscriptionId).trim();
  const oid = String(orgId).trim();

  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id as any, sid)).limit(1);
  if (!sub || (sub.plan !== "starter" && sub.plan !== "pro" && sub.plan !== "business")) {
    return undefined;
  }
  const plan = sub.plan as PaidPlan;

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`caisty:paid-license:${cid}`}::text, 0))`);
    const now = new Date();

    const customerLicenses: LicenseRow[] = await tx
      .select()
      .from(licenses)
      .where(eq(licenses.customerId as any, cid))
      .for("update");

    // 1) Idempotent: this subscription already has its licence.
    const licenseForThisSub = customerLicenses.find(
      (l) => statusOf(l) === "active" && String(l.subscriptionId ?? "") === sid && l.plan !== "trial",
    );
    if (licenseForThisSub) {
      if (periodEnd) {
        await tx
          .update(licenses as any)
          .set({
            validUntil: maxLicenseValidUntil(licenseForThisSub.validUntil as Date | null, periodEnd),
            updatedAt: now,
          } as any)
          .where(eq(licenses.id, licenseForThisSub.id));
      }
      return licenseForThisSub.id;
    }

    const subscriptionBackedPaid = customerLicenses.filter(
      (l) =>
        statusOf(l) === "active" &&
        l.plan !== "trial" &&
        l.subscriptionId != null &&
        String(l.subscriptionId) !== sid,
    );

    // 2) Downgrade via a new subscription while a higher tier is active: unchanged.
    if (subscriptionBackedPaid.some((l) => rank(l.plan) > rank(plan))) {
      return undefined;
    }

    const validUntil =
      periodEnd ?? (sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd as Date) : addMonths(now, 1));
    const maxDevices = maxDevicesForPlan(plan);
    const extra: Record<string, unknown> = {};
    if (sessionId) extra.sessionId = sessionId;
    if (orderId) extra.orderId = orderId;

    // 3) Upgrade / same-tier subscription switch of a paid licence in this organization.
    const paidSource = subscriptionBackedPaid
      .filter((l) => String(l.orgId) === oid && rank(l.plan) <= rank(plan))
      .sort((a, b) => rank(b.plan) - rank(a.plan) || validUntilMs(b) - validUntilMs(a))[0];

    // 4) This customer's trial in this organization (revoked/blocked trials are never revived).
    const trialSource = paidSource
      ? undefined
      : customerLicenses
          .filter((l) => l.plan === "trial" && String(l.orgId) === oid && ["active", "expired"].includes(statusOf(l)))
          .sort((a, b) => validUntilMs(b) - validUntilMs(a))[0];

    const convert = paidSource ?? trialSource;
    let licenseId: string;

    if (convert) {
      const previousSubscriptionId = convert.subscriptionId ? String(convert.subscriptionId) : null;
      await tx
        .update(licenses as any)
        .set({ plan, maxDevices, subscriptionId: sid, status: "active", validUntil, updatedAt: now } as any)
        .where(eq(licenses.id, convert.id));
      await tx.insert(licenseEvents).values({
        orgId: oid,
        licenseId: convert.id,
        type: paidSource ? PLAN_CONVERTED_EVENT : TRIAL_CONVERTED_EVENT,
        metadata: {
          source,
          invoiceId: String(invoiceId),
          subscriptionId: sid,
          customerId: cid,
          fromPlan: convert.plan,
          toPlan: plan,
          fromStatus: convert.status,
          fromSubscriptionId: previousSubscriptionId,
          fromMaxDevices: convert.maxDevices,
          toMaxDevices: maxDevices,
          ...extra,
        },
      } as any);
      if (previousSubscriptionId && previousSubscriptionId !== sid) {
        await tx
          .update(subscriptions as any)
          .set({ status: "cancelled", canceledAt: now, cancelAtPeriodEnd: 0 } as any)
          .where(and(eq(subscriptions.id as any, previousSubscriptionId), eq(subscriptions.status as any, "active")));
      }
      licenseId = convert.id;
    } else {
      // 5) Nothing to convert: issue a new licence (previous behaviour).
      const [created] = await tx
        .insert(licenses)
        .values({
          orgId: oid,
          customerId: cid,
          subscriptionId: sid,
          plan,
          status: "active",
          key: generateLicenseKey("CSTY"),
          maxDevices,
          validFrom: now,
          validUntil,
        } as any)
        .returning();
      if (!created) throw new Error("paid licence insert returned no row");
      await tx.insert(licenseEvents).values({
        orgId: oid,
        licenseId: created.id,
        type: "created",
        metadata: { source, invoiceId: String(invoiceId), subscriptionId: sid, ...extra },
      } as any);
      licenseId = created.id;
    }

    // Remaining same/lower-tier subscription-backed licences end (previous behaviour).
    const toRevoke = subscriptionBackedPaid
      .filter((l) => l.id !== licenseId && rank(l.plan) <= rank(plan))
      .map((l) => l.id);
    if (toRevoke.length) {
      await tx
        .update(licenses as any)
        .set({ status: "revoked", updatedAt: now } as any)
        .where(inArray(licenses.id, toRevoke));
    }

    // Other active same/lower-tier subscriptions are cancelled (previous behaviour).
    const sameOrLower =
      plan === "business"
        ? sql`lower(${subscriptions.plan}) in ('starter', 'pro', 'business')`
        : plan === "pro"
          ? sql`lower(${subscriptions.plan}) in ('starter', 'pro')`
          : sql`lower(${subscriptions.plan}) = 'starter'`;
    await tx
      .update(subscriptions as any)
      .set({ status: "cancelled", canceledAt: now, cancelAtPeriodEnd: 0 } as any)
      .where(
        and(
          eq(subscriptions.customerId as any, cid as any),
          sameOrLower,
          eq(subscriptions.status as any, "active"),
          ne(subscriptions.id as any, sid as any),
        ),
      );

    // Any other active trial of this customer ends (previous behaviour).
    await tx
      .update(licenses as any)
      .set({ status: "revoked", updatedAt: now } as any)
      .where(
        and(
          eq(licenses.customerId as any, cid),
          eq(licenses.plan as any, "trial"),
          sql`lower(coalesce(${licenses.status}, '')) = 'active'`,
          ne(licenses.id, licenseId),
        ),
      );

    return licenseId;
  });
}

/**
 * Durable "one trial per customer" history: true when this customer ever had a trial
 * licence in the organization, including a trial that was later upgraded in place.
 */
export async function customerHasUsedTrial(orgId: string, customerId: string): Promise<boolean> {
  const rows = await db.execute(sql`
    SELECT 1 FROM licenses
     WHERE org_id = ${String(orgId)} AND customer_id = ${String(customerId)} AND plan = 'trial'
    UNION ALL
    SELECT 1 FROM license_events e JOIN licenses l ON l.id = e.license_id
     WHERE e.type = ${TRIAL_CONVERTED_EVENT}
       AND l.org_id = ${String(orgId)} AND l.customer_id = ${String(customerId)}
    LIMIT 1`);
  const list = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []);
  return list.length > 0;
}
