// CLOUD.01 — isolated read-only fixture API for visual review of Caisty Business
// (Plans & Billing). Listens on 127.0.0.1 only, never proxies, never talks to QA
// or production. Any token is accepted; all data is fictitious.
// Usage: node fixture-api.mjs [port]   (default 3481)
import http from "node:http";

const port = Number(process.argv[2] || 3481);
const now = new Date("2026-12-19T09:00:00Z");
const iso = (d) => new Date(d).toISOString();

const routes = {
  "/portal/me": {
    ok: true,
    customer: {
      id: "cust-fixture",
      orgId: "org-fixture",
      name: "Fixture Café GmbH",
      email: "owner@fixture.example.test",
      portalStatus: "active",
      stripeBillingPortalEligible: false,
      paidBillingPeriod: "monthly",
      primaryLicense: null,
    },
  },
  "/portal/licenses": [
    {
      id: "lic-fixture-pro",
      key: "CAISTY-FIXT-PRO0-0001",
      plan: "pro",
      status: "active",
      maxDevices: 3,
      usedSeats: 2,
      devicesCount: 3,
      validUntil: iso("2027-01-18T00:00:00Z"),
      createdAt: iso("2026-12-01T10:00:00Z"),
    },
  ],
  "/portal/invoices": [
    {
      id: "inv-fixture-1",
      number: "FX-2026-0001",
      status: "paid",
      amountCents: 2499,
      currency: "EUR",
      createdAt: iso("2026-12-01T10:00:00Z"),
      dueAt: iso("2026-12-15T10:00:00Z"),
      periodStart: iso("2026-12-01T00:00:00Z"),
      periodEnd: iso("2026-12-31T23:59:59Z"),
      billingPeriod: "monthly",
      plan: "pro",
    },
  ],
  "/portal/devices/management": {
    ok: true,
    summary: {
      plan: "pro",
      maxDevices: 3,
      unlimitedDevices: false,
      usedSeats: 2,
      activeCount: 2,
      blockedCount: 0,
      pendingCount: 1,
      rejectedCount: 0,
      releasedCount: 0,
      remainingSeats: 1,
      overLimit: false,
    },
    devices: [],
  },
  "/portal/devices": [],
  "/portal/subscription-status": {
    ok: true, managed: true, state: "active", plan: "pro", enforced: false,
    newSalesAllowed: true, wouldBlockNewSales: false, salesAllowedUntil: null,
    trialStartedAt: null, trialEndsAt: null, currentPeriodEnd: iso("2027-01-18T00:00:00Z"),
    daysRemaining: 30, warning: false, seatLimit: 3,
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Content-Type", "application/json");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  if (req.method !== "GET") return res.writeHead(405).end(JSON.stringify({ ok: false, error: "read_only_fixture" }));
  const body = routes[url.pathname];
  if (body === undefined) return res.writeHead(404).end(JSON.stringify({ ok: false, error: "not_in_fixture" }));
  res.writeHead(200).end(JSON.stringify(body));
});
server.listen(port, "127.0.0.1", () => console.log(`fixture-api on http://127.0.0.1:${port} (${iso(now)})`));
