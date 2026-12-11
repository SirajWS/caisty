import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authenticatePosDevice } from "../../lib/posDeviceAuth.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

// The suite uses the repository's pgTestTarget.setup.ts disposal guard.
describe.skipIf(process.env.CAISTY_PG_INTEGRATION !== "1")("POS sync recovery", () => {
  let sql: ReturnType<typeof postgres>;
  const service = new PosSyncService();
  const soldAt = "2024-06-08T10:00:00.000Z";
  const localOrderId = randomUUID();
  const localReceiptId = randomUUID();
  const localPaymentId = randomUUID();
  const total = 1190;
  const receiptNumber = "R20240608-K91-0001";
  const sale = [
    { type: "order", eventId: randomUUID(), payload: { localOrderId, currency: "EUR", soldAt, status: "closed", totalCents: total,
      lines: [{ lineIndex: 0, productName: "Synthetic sale", quantity: 1, unitPriceCents: total, lineTotalCents: total, taxRateBps: 1900 }] } },
    { type: "receipt", eventId: randomUUID(), payload: { localOrderId, localReceiptId, receiptNumber, currency: "EUR", soldAt,
      netCents: 1000, taxCents: 190, grossCents: total, financialCalculationVersion: 1, fiscalStatus: "pending" } },
    { type: "payment", eventId: randomUUID(), payload: { localOrderId, localReceiptId, localPaymentId, currency: "EUR",
      amountCents: total, method: "cash", paidAt: soldAt } },
  ];

  async function terminal() {
    const orgId = randomUUID(), customerId = randomUUID(), licenseId = randomUUID(), deviceId = randomUUID();
    const licenseKey = "SYNTH-" + randomUUID();
    await sql`INSERT INTO orgs (id,name,slug) VALUES (${orgId},'SR1 synthetic',${orgId})`;
    await sql`INSERT INTO customers (id,org_id,name,email) VALUES (${customerId},${orgId},'Synthetic',${orgId + "@example.invalid"})`;
    await sql`INSERT INTO licenses (id,org_id,customer_id,key,plan,max_devices,status)
      VALUES (${licenseId},${orgId},${customerId},${licenseKey},'pro',3,'active')`;
    await sql`INSERT INTO devices (id,org_id,customer_id,name,type,status,license_id,station_code)
      VALUES (${deviceId},${orgId},${customerId},'Synthetic terminal','pos','active',${licenseId},'K91')`;
    await sql`INSERT INTO business_profiles (org_id,company_name,currency,country) VALUES (${orgId},'Synthetic','EUR','DE')`;
    return { orgId, deviceId, licenseKey };
  }

  beforeAll(async () => {
    sql = postgres(process.env.FIXTURE_DATABASE_URL!, { max: 1 });
    const [target] = await sql`SELECT receipt_retention_disposable_db() AS disposable`;
    expect(target.disposable).toBe(true);
  });
  afterAll(async () => { await sql?.end(); });

  it.each([
    { alreadyStored: 1, missing: "receipt and payment" },
    { alreadyStored: 2, missing: "payment only" },
  ])("recovers $missing and preserves the historical sale across both replay paths", async ({ alreadyStored }) => {
    const device = await terminal();
    const auth = await authenticatePosDevice(device);
    if (!auth.ok) throw new Error("Synthetic device authorization failed");
    async function send(events: typeof sale, batchId = randomUUID()) {
      const result = validateSyncBatchRequest({ deviceId: device.deviceId, licenseKey: device.licenseKey, batch: { batchId, sequence: 1 }, events });
      if (!result.ok || !auth.ok) throw new Error("Invalid synthetic request: " + JSON.stringify(result));
      return service.processBatch(result.request, auth.context, batchId);
    }
    const orders = () => sql`SELECT * FROM pos_orders WHERE org_id=${device.orgId}`;
    const lines = () => sql`SELECT l.* FROM pos_order_lines l JOIN pos_orders o ON o.id=l.order_id WHERE o.org_id=${device.orgId} ORDER BY l.id`;
    const receipts = () => sql`SELECT * FROM pos_receipts WHERE org_id=${device.orgId}`;
    const payments = () => sql`SELECT * FROM pos_sale_payments WHERE org_id=${device.orgId}`;

    const stored = sale.slice(0, alreadyStored);
    expect(await send(stored)).toMatchObject({ accepted: stored.map(e => e.eventId), failed: [] });
    const oldOrders = await orders(), oldLines = await lines();
    expect(oldOrders).toHaveLength(1);
    expect(oldLines).toHaveLength(1);
    const oldReceipts = await receipts();
    expect(oldReceipts).toHaveLength(alreadyStored - 1);
    expect(await payments()).toHaveLength(0);
    const batch = randomUUID();
    const result = await send(sale, batch);
    expect(result).toMatchObject({ accepted: sale.slice(alreadyStored).map(e => e.eventId), duplicate: stored.map(e => e.eventId), failed: [] });
    const historicReceipts = await receipts(), historicPayments = await payments();
    expect(historicReceipts).toHaveLength(1);
    if (oldReceipts.length) expect(historicReceipts).toEqual(oldReceipts);
    expect(historicPayments).toHaveLength(1);
    expect(historicReceipts[0]).toMatchObject({ local_receipt_id: localReceiptId, receipt_number: receiptNumber, device_id: device.deviceId,
      net_cents: 1000, tax_cents: 190, gross_cents: total, currency: "EUR", financial_calculation_version: 1, sold_at: new Date(soldAt) });
    expect(historicPayments[0]).toMatchObject({ local_receipt_id: localReceiptId, local_payment_id: localPaymentId,
      method: "cash", amount_cents: total, currency: "EUR", paid_at: new Date(soldAt) });
    const settledOrders = await orders();
    expect(settledOrders).toHaveLength(1);
    expect(settledOrders[0]).toEqual({ ...oldOrders[0], payment_status: "paid", updated_at: expect.any(Date) });
    expect(await send(sale, batch)).toMatchObject({ accepted: result.accepted, duplicate: result.duplicate, failed: [] });
    expect(await send(sale)).toMatchObject({ accepted: [], duplicate: sale.map(e => e.eventId), failed: [] });
    expect(await orders()).toEqual(settledOrders);
    expect(await lines()).toEqual(oldLines);
    expect(await receipts()).toEqual(historicReceipts);
    expect(await payments()).toEqual(historicPayments);
    const events = await sql`SELECT sync_event_id FROM pos_sync_events WHERE org_id=${device.orgId}`;
    expect(events.map(e => e.sync_event_id).sort()).toEqual(sale.map(e => e.eventId).sort());
  });

  it("historical recovery preserves a pre-existing payment and the original owner of two failed events", async () => {
    const device = await terminal();

    // Match the legacy shape: three-decimal currency and unknown historical tax version.
    await sql`UPDATE business_profiles SET currency='TND' WHERE org_id=${device.orgId}`;
    const events = sale.map(e => {
      const payload: Record<string, unknown> = { ...e.payload, currency: "TND" };
      if (e.type === "receipt") {
        payload.receiptNumber = "SR1-legacy";
        delete payload.financialCalculationVersion;
      }
      return { ...e, payload };
    });
    const submit = async (rows: typeof events, sender = device) => {
      const auth = await authenticatePosDevice(sender);
      if (!auth.ok) throw new Error("Synthetic authentication failed");
      const validated = validateSyncBatchRequest({ deviceId: sender.deviceId, licenseKey: sender.licenseKey,
        batch: { batchId: randomUUID(), sequence: 1 }, events: rows });
      if (!validated.ok) throw new Error("Invalid synthetic historical fixture");
      return service.processBatch(validated.request, auth.context);
    };
    const [order, receipt, payment] = events;
    const paid = await submit([payment]);
    expect(paid.accepted).toEqual([payment.eventId]);
    const paymentRows = () => sql`SELECT * FROM pos_sale_payments WHERE org_id=${device.orgId}`;
    const paidBefore = await paymentRows();
    expect(paidBefore).toHaveLength(1);
    for (const e of [order, receipt]) {
      await sql`INSERT INTO pos_sync_events
        (sync_event_id,batch_id,org_id,device_id,event_type,entity_local_id,status,error_code)
        VALUES (${e.eventId},${paid.batchId},${device.orgId},${device.deviceId},${e.type},
        ${e.type === "order" ? localOrderId : localReceiptId},'failed','server_error')`;
    }
    const ledger = () => sql`SELECT sync_event_id,device_id,status FROM pos_sync_events
      WHERE org_id=${device.orgId} ORDER BY sync_event_id`;
    expect((await ledger()).filter(row => row.status === "failed")).toHaveLength(2);
    const peer = { ...device, deviceId: randomUUID() };
    await sql`INSERT INTO devices (id,org_id,customer_id,name,type,status,license_id,station_code)
      SELECT ${peer.deviceId},org_id,customer_id,'Replacement','pos','active',license_id,'K92'
      FROM devices WHERE id=${device.deviceId}`;
    const beforeRetry = await sql`SELECT * FROM pos_sync_events WHERE org_id=${device.orgId} ORDER BY id`;
    const denied = await submit([order, receipt], peer);
    expect(denied.accepted).toEqual([]);
    expect(denied.duplicate).toEqual([]);
    expect(denied.failed.map(f => [f.eventId, f.code])).toEqual([
      [order.eventId, "sync_event_device_mismatch"], [receipt.eventId, "sync_event_device_mismatch"],
    ]);
    expect(await sql`SELECT * FROM pos_sync_events WHERE org_id=${device.orgId} ORDER BY id`).toEqual(beforeRetry);
    expect(await sql`SELECT id FROM pos_orders WHERE org_id=${device.orgId}`).toHaveLength(0);
    expect(await sql`SELECT id FROM pos_receipts WHERE org_id=${device.orgId}`).toHaveLength(0);
    expect(await submit([order, receipt])).toMatchObject({ accepted: [order.eventId, receipt.eventId], duplicate: [], failed: [] });
    expect(await submit([order, receipt])).toMatchObject({ accepted: [], duplicate: [order.eventId, receipt.eventId], failed: [] });
    expect(await ledger()).toEqual(events.map(e => ({ sync_event_id: e.eventId, device_id: device.deviceId, status: "accepted" }))
      .sort((a,b) => a.sync_event_id.localeCompare(b.sync_event_id)));
    expect(await paymentRows()).toEqual(paidBefore);
    const orders = await sql`SELECT * FROM pos_orders WHERE org_id=${device.orgId}`;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({device_id: device.deviceId, local_order_id: localOrderId, currency: "TND", total_cents: total, sold_at: new Date(soldAt)});
    const receipts = await sql`SELECT * FROM pos_receipts WHERE org_id=${device.orgId}`;
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({device_id: device.deviceId, local_receipt_id: localReceiptId, receipt_number: "SR1-legacy",
      gross_cents: total, net_cents: 1000, tax_cents: 190, currency: "TND", financial_calculation_version: null, sold_at: new Date(soldAt)});
    // The real historical owners are released. Normal device authentication must stay closed.
    await sql`UPDATE devices SET status='released' WHERE id=${device.deviceId}`;
    expect(await authenticatePosDevice(device)).toMatchObject({ok:false, statusCode:403});
    // A read-only acknowledgement can still be checked after release without another submission.
    const matchesAcceptedPayment = async (owner: string, amount: number) => sql.begin("read only", async tx => {
      const [row] = await tx`SELECT e.status,e.device_id, p.amount_cents,p.currency,p.paid_at,
        p.local_order_id,p.local_receipt_id,p.method FROM pos_sync_events e JOIN pos_sale_payments p
        ON p.org_id=e.org_id AND p.device_id=e.device_id AND p.local_payment_id=e.entity_local_id
        WHERE e.sync_event_id=${payment.eventId} AND e.event_type='payment' AND e.status='accepted'
          AND e.org_id=${device.orgId} AND e.device_id=${owner} AND p.amount_cents=${amount}
          AND p.local_payment_id=${localPaymentId} AND p.local_order_id=${localOrderId}
          AND p.local_receipt_id=${localReceiptId} AND p.currency='TND' AND p.method='cash'
          AND p.paid_at=${soldAt}::timestamptz`;
      return Boolean(row);
    });
    expect(await matchesAcceptedPayment(device.deviceId, total)).toBe(true);
    expect(await matchesAcceptedPayment(device.deviceId, total + 1)).toBe(false);
    expect(await matchesAcceptedPayment(randomUUID(), total)).toBe(false);
    expect(orders[0].payment_status).toBe("paid");
  });

  it.each([
    { mode: "partial", expected: "pending" },
    { mode: "concurrent", expected: "paid" },
  ])("derives payment status for a $mode manual settlement", async ({ mode, expected }) => {
    const device = await terminal();
    const auth = await authenticatePosDevice(device);
    if (!auth.ok) throw new Error("Synthetic authentication failed");
    async function send(type: string, payload: Record<string, unknown>) {
      const result = validateSyncBatchRequest({ deviceId: device.deviceId, licenseKey: device.licenseKey,
        batch: { batchId: randomUUID(), sequence: 1 }, events: [{ type, eventId: randomUUID(), payload }] });
      if (!result.ok || !auth.ok) throw new Error("Invalid synthetic settlement fixture");
      expect((await service.processBatch(result.request, auth.context)).failed).toEqual([]);
    }
    const order = () => send("order", { ...sale[0].payload, paymentStatus: "pending" });
    const payment = () => send("payment", { ...sale[2].payload, amountCents: mode === "partial" ? total - 1 : total });
    if (mode === "partial") {
      await payment();
      await order();
    } else {
      await Promise.all([order(), payment()]);
    }
    const stored = await sql`SELECT payment_status,total_cents FROM pos_orders WHERE org_id=${device.orgId}`;
    expect(stored).toEqual([{payment_status: expected,total_cents: total}]);
    expect(await sql`SELECT id FROM pos_sale_payments WHERE org_id=${device.orgId}`).toHaveLength(1);
  });

  it("rejects a second organization's license for the original device before ingestion", async () => {
    const a = await terminal(), b = await terminal();
    expect((await authenticatePosDevice(b)).ok).toBe(true);
    expect(await authenticatePosDevice({ deviceId: a.deviceId, licenseKey: b.licenseKey })).toMatchObject({ ok: false, statusCode: 403 });
    expect(await sql`SELECT id FROM pos_sync_batches WHERE org_id IN (${a.orgId},${b.orgId})`).toHaveLength(0);
  });
});
