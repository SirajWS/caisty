import {
  pgTable,
  uuid,
  smallint,
  jsonb,
  char,
  varchar,
  integer,
  timestamp,
  primaryKey,
  customType,
} from "drizzle-orm/pg-core";
import { orgs } from "./orgs.js";
import { posReceipts } from "./posSync.js";

/**
 * RECEIPT.PRESENTATION.CLOUD.1 — migration 049. Append-only (triggers); the
 * runtime role has SELECT and INSERT only. Queries must be guarded by
 * `receiptPresentationStorageAvailable()` until 049 is applied.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const posReceiptPresentationSnapshots = pgTable("pos_receipt_presentation_snapshots", {
  receiptId: uuid("receipt_id")
    .primaryKey()
    .references(() => posReceipts.id, { onDelete: "cascade" }),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  sourceDeviceId: uuid("source_device_id").notNull(),
  schemaVersion: smallint("schema_version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  snapshotSha256: char("snapshot_sha256", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orgReceiptAssets = pgTable(
  "org_receipt_assets",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    sha256: char("sha256", { length: 64 }).notNull(),
    mimeType: varchar("mime_type", { length: 16 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    bytes: bytea("bytes").notNull(),
    uploadedByDeviceId: uuid("uploaded_by_device_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.orgId, t.sha256] }) }),
);
