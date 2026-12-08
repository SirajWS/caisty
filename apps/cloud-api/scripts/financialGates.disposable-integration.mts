// FINANCIAL.GATES.1 integration — DISPOSABLE database only (fg1int-pg on an isolated network).
// Never run against staging or production. Procedure (2026-12-08):
//   docker network create --internal fg1int-net
//   postgres:16-alpine "fg1int-pg" on that network (POSTGRES_USER=caisty); restore the pre-052 roles + dump;
//   apply 052 as caisty_migrator; give caisty_app a throwaway password on the disposable DB only;
//   run this file with tsx in a node:22-alpine container on fg1int-net, cloud-api mounted read-only,
//   an empty file mounted over apps/cloud-api/.env, DATABASE_URL=postgres://caisty_app:<throwaway>@fg1int-pg:5432/caisty;
//   then remove the containers and the network.
import postgres from "/app/apps/cloud-api/node_modules/postgres/src/index.js";
import { drizzle } from "/app/apps/cloud-api/node_modules/drizzle-orm/postgres-js/index.js";
import { sql } from "/app/apps/cloud-api/node_modules/drizzle-orm/index.js";
import * as fg from "/app/apps/cloud-api/src/lib/financialGates.js";

if (!String(process.env.DATABASE_URL).includes("@fg1int-pg:")) throw new Error("refusing: not the disposable database");
const client = postgres(process.env.DATABASE_URL!, { max: 10, onnotice: () => {} });
const db = drizzle(client);
fg.__setFinancialGatesExecutorForTests((q) => db.execute(q));
const results: Array<[string, boolean, string?]> = [];
const check = (name: string, ok: boolean, info = "") => results.push([name, ok, info]);
const rows = async <T,>(q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as T[];

const [orgA, orgB] = (await rows<{ id: string }>(sql`SELECT id::text FROM orgs ORDER BY id LIMIT 2`)).map((r) => r.id);
const [admin] = (await rows<{ id: string }>(sql`SELECT id::text FROM admin_users ORDER BY id LIMIT 1`)).map((r) => r.id);
const base = { adminUserId: admin, reason: "FG1 integration test on disposable DB" };

// 1) Concurrent configuration revision protection
const first = await Promise.all(Array.from({ length: 6 }, (_, i) =>
  fg.saveOrgFinancialGates({ ...base, orgId: orgA, expectedRevision: 0, checkoutInclusiveVatReady: i % 2 === 0, cloudPosRefundReady: false })));
check("concurrent create (6x rev 0): exactly one wins", first.filter((r) => r.ok).length === 1 && first.filter((r) => !r.ok && r.code === "revision_conflict").length === 5);
const second = await Promise.all(Array.from({ length: 8 }, () =>
  fg.saveOrgFinancialGates({ ...base, orgId: orgA, expectedRevision: 1, checkoutInclusiveVatReady: true, cloudPosRefundReady: true })));
check("concurrent update (8x rev 1): exactly one wins", second.filter((r) => r.ok).length === 1 && second.filter((r) => !r.ok && r.code === "revision_conflict").length === 7);
const stale = await fg.saveOrgFinancialGates({ ...base, orgId: orgA, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false });
check("stale expectedRevision rejected", !stale.ok && stale.code === "revision_conflict");
const a = await fg.loadOrgFinancialGates(orgA);
const ev = await fg.listOrgFinancialGateEvents(orgA);
check("final revision 2, both enabled, 2 audit events", a.revision === 2 && a.checkoutInclusiveVatReady && a.cloudPosRefundReady && ev.length === 2 && ev[0].revision === 2 && ev[1].revision === 1, `rev=${a.revision} events=${ev.length}`);
let skipErr = "";
try { await db.execute(sql`UPDATE org_financial_gates SET revision = revision + 5, change_reason = 'skip revision attempt' WHERE org_id = ${orgA}`); } catch (e) { skipErr = String((e as Error).message); }
check("revision skip rejected by trigger (app role)", skipErr !== "", skipErr.slice(0, 60));
const inv = await fg.saveOrgFinancialGates({ ...base, orgId: orgA, expectedRevision: 2, checkoutInclusiveVatReady: "yes", cloudPosRefundReady: false });
const short = await fg.saveOrgFinancialGates({ ...base, reason: "short", orgId: orgA, expectedRevision: 2, checkoutInclusiveVatReady: false, cloudPosRefundReady: false });
check("non-boolean gate and short reason rejected", !inv.ok && inv.code === "invalid_request" && !short.ok && short.code === "invalid_request");

// 2) Cross-organization isolation
const b = await fg.loadOrgFinancialGates(orgB);
check("other org unaffected (default, false)", b.source === "default" && !b.checkoutInclusiveVatReady && !b.cloudPosRefundReady && b.revision === 0);
const cross = fg.posFinancialGatesPayload(a, { orgId: orgB, deviceId: "dev" });
check("payload of org A for a device of org B → false", !cross.gates.checkoutInclusiveVatReady && !cross.gates.cloudPosRefundReady);
let moveErr = "";
try { await db.execute(sql`UPDATE org_financial_gates SET org_id = ${orgB}, revision = revision + 1, change_reason = 'move org attempt' WHERE org_id = ${orgA}`); } catch (e) { moveErr = String((e as Error).message); }
check("moving gates to another org rejected", moveErr !== "", moveErr.slice(0, 60));
let evErr = "";
try { await db.execute(sql`INSERT INTO org_financial_gate_events (org_id, revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready, change_reason, updated_by_admin_user_id) VALUES (${orgB}, 1, true, true, 'forged event attempt', ${admin})`); } catch (e) { evErr = String((e as Error).message); }
check("app role cannot forge audit events", evErr !== "", evErr.slice(0, 60));
let delErr = "";
try { await db.execute(sql`DELETE FROM org_financial_gates WHERE org_id = ${orgA}`); } catch (e) { delErr = String((e as Error).message); }
check("app role cannot delete gate row", delErr !== "", delErr.slice(0, 60));
const missing = await fg.saveOrgFinancialGates({ ...base, orgId: "99999999-9999-4999-8999-999999999999", expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: true });
check("unknown org rejected", !missing.ok && missing.code === "org_not_found");

// 3) Refund replay / idempotency lookup
const [evt] = await rows<{ org_id: string; event_id: string }>(sql`SELECT org_id::text, event_id::text FROM pos_receipt_events WHERE event_id IS NOT NULL ORDER BY created_at LIMIT 1`);
if (evt) {
  const other = evt.org_id === orgA ? orgB : orgA;
  check("recorded event of own org → replay", await fg.refundEventAlreadyRecorded(evt.org_id, evt.event_id));
  check("same event id under another org → not a replay", !(await fg.refundEventAlreadyRecorded(other, evt.event_id)));
} else check("pos_receipt_events has events", false);
check("unknown event id → not a replay", !(await fg.refundEventAlreadyRecorded(orgA, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")));
check("malformed ids → not a replay", !(await fg.refundEventAlreadyRecorded(orgA, "x' OR 1=1 --")));

// 4) Unreadable storage → "unavailable" (never default false), save refused
fg.__setFinancialGatesExecutorForTests(async () => { throw new Error("connection lost"); });
const un = await fg.loadOrgFinancialGates(orgA);
check("unreadable storage → source unavailable", un.source === "unavailable");
const unSave = await fg.saveOrgFinancialGates({ ...base, orgId: orgA, expectedRevision: 2, checkoutInclusiveVatReady: false, cloudPosRefundReady: false });
check("save while unreadable → unavailable", !unSave.ok && unSave.code === "unavailable");
check("replay lookup while unreadable → fails closed (false)", !(await fg.refundEventAlreadyRecorded(orgA, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")));

for (const [n, ok, info] of results) console.log(ok ? "PASS" : "FAIL", n, info ? `(${info})` : "");
console.log(`${results.filter((r) => r[1]).length}/${results.length} passed`);
await client.end();
process.exit(results.every((r) => r[1]) ? 0 : 1);
