import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * AUDIT.DBROLE.1 — least-privilege runtime role. Checks the live database against
 * the permission matrix in docs/AUDIT.DBROLE.1/03_grants.sql. Read-only except for
 * probes that run inside transactions which are always rolled back.
 *
 * Runs only with CAISTY_PG_INTEGRATION=1 and only once the roles exist (before the
 * rollout every test is skipped). The connection (DATABASE_URL) must be a role that
 * may SET ROLE caisty_app: the bootstrap superuser on staging.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const APP = "caisty_app";

type Priv = "SELECT" | "INSERT" | "UPDATE" | "DELETE";
const SIU: Priv[] = ["SELECT", "INSERT", "UPDATE"];
const SIUD: Priv[] = ["SELECT", "INSERT", "UPDATE", "DELETE"];
const SID: Priv[] = ["SELECT", "INSERT", "DELETE"];
const SI: Priv[] = ["SELECT", "INSERT"];
const S: Priv[] = ["SELECT"];

export const DBROLE1_MATRIX: Record<string, Priv[]> = {
  admin_password_resets: SIU, admin_permissions: SIU, admin_users: SIU, business_profiles: SIU,
  catalog_categories: SIU, catalog_products: SIU, customers: SIU, devices: SIU,
  employee_credentials: SIU, employee_device_assignments: SIU, employee_sessions: SIU, employees: SIU,
  fiscal_configurations: SIU, idempotency_keys: SIU, licenses: SIU, notifications: SIU,
  org_station_counters: SIU, orgs: SIU, pos_channels: SIU, pos_orders: SIU, pos_receipts: SIU,
  pos_sale_payments: SIU, pos_shifts: SIU, pos_sync_batches: SIU, pos_sync_events: SIU, webhooks: SIU,
  employee_auth_attempts: SIUD, portal_email_verifications: SIUD, portal_password_resets: SIUD,
  catalog_product_devices: SID, employee_permission_overrides: SID, invoices: SID,
  pos_order_lines: SID, subscriptions: SID,
  catalog_product_images: SI, catalog_product_sources: SI, customer_auth_providers: SI,
  employee_management_events: SI, license_events: SI, organization_owners: SI, payments: SI,
  pos_receipt_events: SI, pos_receipt_original_lines: SI, support_messages: SI, users: SI,
  employee_auth_events: SI,
  billing_customers: S, country_config: S, invoice_lines: S,
};

/**
 * RECEIPT.PRESENTATION.CLOUD.1 — tables of migration 049 (append-only, SELECT/INSERT).
 * Expected only once 049 is applied; both or neither must exist.
 */
export const MIGRATION_049_MATRIX: Record<string, Priv[]> = {
  pos_receipt_presentation_snapshots: SI,
  org_receipt_assets: SI,
};

/**
 * RECEIPT.BRANDING.CLOUD.1 — tables of migration 050 (versioned branding, no DELETE;
 * history written by a trigger, read-only for the API). Both or neither must exist.
 */
export const MIGRATION_050_MATRIX: Record<string, Priv[]> = {
  org_receipt_branding: SIU,
  org_receipt_branding_history: S,
};

const ALL_PRIVS = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;

describe.skipIf(!LIVE)("AUDIT.DBROLE.1 runtime role", () => {
  let sql: ReturnType<typeof postgres>;
  let rolesExist = false;

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL as string, { max: 1, onnotice: () => {} });
    const rows = await sql`SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN ('caisty_app','caisty_owner','caisty_migrator')`;
    rolesExist = rows[0].n === 3;
  });
  afterAll(async () => {
    await sql?.end();
  });

  /** Runs `body` as caisty_app inside a transaction that is always rolled back. */
  async function asApp(body: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<string | null> {
    try {
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE caisty_app`;
        await body(tx);
        throw new Error("__rollback__");
      });
    } catch (err) {
      const msg = (err as Error).message;
      return msg === "__rollback__" ? null : msg;
    }
    return null;
  }

  it("has safe role attributes and no memberships", async (ctx) => {
    if (!rolesExist) ctx.skip();
    const [r] = await sql`
      SELECT rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolcanlogin
      FROM pg_roles WHERE rolname = ${APP}`;
    expect(r).toEqual({
      rolsuper: false, rolcreaterole: false, rolcreatedb: false,
      rolreplication: false, rolbypassrls: false, rolcanlogin: true,
    });
    const members = await sql`SELECT 1 FROM pg_auth_members WHERE member = ${APP}::regrole`;
    expect(members).toHaveLength(0);
    const owned = await sql`
      SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relowner = ${APP}::regrole`;
    expect(owned[0].n).toBe(0);
  });

  it("covers every public table and matches the matrix exactly", async (ctx) => {
    if (!rolesExist) ctx.skip();
    const tables = await sql<{ relname: string }[]>`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY 1`;
    const names = tables.map((t) => t.relname);
    const present049 = Object.keys(MIGRATION_049_MATRIX).filter((name) => names.includes(name));
    expect([0, Object.keys(MIGRATION_049_MATRIX).length]).toContain(present049.length);
    const present050 = Object.keys(MIGRATION_050_MATRIX).filter((name) => names.includes(name));
    expect([0, Object.keys(MIGRATION_050_MATRIX).length]).toContain(present050.length);
    const matrix = {
      ...DBROLE1_MATRIX,
      ...(present049.length ? MIGRATION_049_MATRIX : {}),
      ...(present050.length ? MIGRATION_050_MATRIX : {}),
    };
    expect(names.sort()).toEqual(Object.keys(matrix).sort());
    for (const { relname } of tables) {
      const granted: string[] = [];
      for (const p of ALL_PRIVS) {
        const [row] = await sql`SELECT has_table_privilege(${APP}, ${"public." + relname}, ${p}) AS ok`;
        if (row.ok) granted.push(p);
      }
      expect({ table: relname, granted }).toEqual({ table: relname, granted: matrix[relname] });
    }
  });

  it("may insert and read authentication audit events", async (ctx) => {
    if (!rolesExist) ctx.skip();
    const err = await asApp(async (tx) => {
      await tx`INSERT INTO employee_auth_events (org_id, event_type, reason_code)
               SELECT id, 'LOGIN_FAILED', 'dbrole_probe' FROM orgs LIMIT 1`;
      await tx`SELECT count(*) FROM employee_auth_events`;
    });
    expect(err).toBeNull();
  });

  const refused: [string, string, RegExp][] = [
    ["UPDATE", "UPDATE employee_auth_events SET reason_code = 'x' WHERE false", /permission denied/],
    ["DELETE", "DELETE FROM employee_auth_events WHERE false", /permission denied/],
    ["TRUNCATE", "TRUNCATE employee_auth_events", /permission denied/],
    ["DISABLE TRIGGER", "ALTER TABLE employee_auth_events DISABLE TRIGGER trg_employee_auth_events_append_only", /must be owner/],
    ["DROP", "DROP TABLE employee_auth_events", /must be owner/],
    ["replica bypass", "SET LOCAL session_replication_role = replica", /permission denied to set parameter/],
    ["DELETE orgs (cascade)", "DELETE FROM orgs WHERE false", /permission denied/],
    ["DELETE receipts", "DELETE FROM pos_receipts WHERE false", /permission denied/],
    ["CREATE TABLE", "CREATE TABLE dbrole_probe (id int)", /permission denied for schema/],
    ["replace trigger function",
      "CREATE OR REPLACE FUNCTION employee_auth_events_append_only() RETURNS trigger AS $f$ BEGIN RETURN OLD; END $f$ LANGUAGE plpgsql",
      /permission denied for schema|must be owner/],
  ];
  for (const [label, statement, expected] of refused) {
    it(`is refused: ${label}`, async (ctx) => {
      if (!rolesExist) ctx.skip();
      const err = await asApp((tx) => tx.unsafe(statement));
      expect(err).toMatch(expected);
    });
  }

  it("cannot reach the owner or migrator roles", async (ctx) => {
    if (!rolesExist) ctx.skip();
    const [r] = await sql`
      SELECT pg_has_role(${APP}, 'caisty_owner', 'MEMBER') AS owner,
             pg_has_role(${APP}, 'caisty_migrator', 'MEMBER') AS migrator`;
    expect(r).toEqual({ owner: false, migrator: false });
  });
});
