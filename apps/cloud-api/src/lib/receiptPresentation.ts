/**
 * RECEIPT.PRESENTATION.CLOUD.1 — historical receipt presentation (migration 049).
 *
 * The selling POS freezes the company identity, footer texts, logo / footer
 * image references (SHA-256 of the canonical data URL), station code and name
 * and the queue number at checkout. Cloud validates that snapshot, stores it
 * once per receipt (never updated) and returns it on every read path, so every
 * station and the Business Portal show the original presentation.
 *
 * - No money fields and no seller: financial values stay in pos_receipts and
 *   the verified seller in pos_receipt_events (EMP.SALES.1).
 * - An invalid or missing presentation never rejects a sale; the receipt is
 *   then simply "not recorded".
 * - Until migration 049 is applied every function here is inert (the storage
 *   availability check is false), so this code can ship before the migration.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  orgReceiptAssets,
  posReceiptPresentationSnapshots,
} from "../db/schema/receiptPresentation.js";

export {
  RECEIPT_PRESENTATION_VERSION,
  RECEIPT_PRESENTATION_MAX_BYTES,
  RECEIPT_ASSET_MAX_BYTES,
  RECEIPT_ASSET_MIME_TYPES,
  canonicalJson,
  sha256Hex,
  parseReceiptPresentation,
  parseReceiptAssetDataUrl,
  receiptAssetDataUrl,
} from "./receiptPresentationSchema.js";
export type {
  ReceiptAssetMime,
  ReceiptPresentationV1,
  ParsedReceiptPresentation,
  ParsedReceiptAsset,
} from "./receiptPresentationSchema.js";
import {
  RECEIPT_PRESENTATION_VERSION,
  parseReceiptPresentation,
  receiptAssetDataUrl,
  sha256Hex,
  type ParsedReceiptAsset,
  type ParsedReceiptPresentation,
  type ReceiptPresentationV1,
} from "./receiptPresentationSchema.js";

const SHA256_HEX = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------
// Storage availability (migration 049)
// ---------------------------------------------------------------------------

let availability: { value: boolean; checkedAt: number } | null = null;
const RECHECK_MS = 60_000;

/** True once both 049 tables exist. Cached; a missing table is re-checked every minute. */
export async function receiptPresentationStorageAvailable(): Promise<boolean> {
  const now = Date.now();
  if (availability && (availability.value || now - availability.checkedAt < RECHECK_MS)) {
    return availability.value;
  }
  try {
    const rows = (await db.execute(sql`
      SELECT (to_regclass('public.pos_receipt_presentation_snapshots') IS NOT NULL
          AND to_regclass('public.org_receipt_assets') IS NOT NULL) AS ok`)) as unknown as Array<{ ok: boolean }>;
    availability = { value: rows?.[0]?.ok === true, checkedAt: now };
  } catch {
    availability = { value: false, checkedAt: now };
  }
  return availability.value;
}

/** Tests only. */
export function setReceiptPresentationStorageAvailableForTests(value: boolean | null) {
  availability = value == null ? null : { value, checkedAt: Date.now() };
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

type Executor = Pick<typeof db, "insert" | "select">;

/**
 * Store the presentation of a receipt once. A second call (retry, duplicate
 * event, concurrent request) never changes the stored row.
 * @returns "stored" | "exists" | "unavailable"
 */
export async function storeReceiptPresentationOnce(
  executor: Executor,
  input: { orgId: string; receiptId: string; sourceDeviceId: string; presentation: ParsedReceiptPresentation & { ok: true } },
): Promise<"stored" | "exists" | "unavailable"> {
  if (!(await receiptPresentationStorageAvailable())) return "unavailable";
  const inserted = await executor
    .insert(posReceiptPresentationSnapshots)
    .values({
      receiptId: input.receiptId,
      orgId: input.orgId,
      sourceDeviceId: input.sourceDeviceId,
      schemaVersion: RECEIPT_PRESENTATION_VERSION,
      snapshot: input.presentation.value,
      snapshotSha256: input.presentation.sha256,
    })
    .onConflictDoNothing({ target: posReceiptPresentationSnapshots.receiptId })
    .returning({ receiptId: posReceiptPresentationSnapshots.receiptId });
  return inserted.length ? "stored" : "exists";
}

/** Presentations of receipts in one organization, by receipt id. */
export async function loadReceiptPresentations(
  orgId: string,
  receiptIds: string[],
): Promise<Map<string, ReceiptPresentationV1>> {
  const out = new Map<string, ReceiptPresentationV1>();
  const ids = [...new Set(receiptIds.filter(Boolean))];
  if (!ids.length || !(await receiptPresentationStorageAvailable())) return out;
  const rows = await db
    .select({
      receiptId: posReceiptPresentationSnapshots.receiptId,
      snapshot: posReceiptPresentationSnapshots.snapshot,
    })
    .from(posReceiptPresentationSnapshots)
    .where(
      and(
        eq(posReceiptPresentationSnapshots.orgId, orgId),
        inArray(posReceiptPresentationSnapshots.receiptId, ids),
      ),
    );
  for (const row of rows) {
    // Re-validate on read: only the v1 shape ever leaves the API.
    const parsed = parseReceiptPresentation(row.snapshot);
    if (parsed.ok) out.set(row.receiptId, parsed.value);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Assets (logo / footer image)
// ---------------------------------------------------------------------------

/** Insert once per organization; an existing asset is never replaced. */
export async function storeReceiptAssetOnce(input: {
  orgId: string;
  deviceId: string | null;
  asset: ParsedReceiptAsset & { ok: true };
}): Promise<"stored" | "exists" | "unavailable"> {
  if (!(await receiptPresentationStorageAvailable())) return "unavailable";
  const inserted = await db
    .insert(orgReceiptAssets)
    .values({
      orgId: input.orgId,
      sha256: input.asset.sha256,
      mimeType: input.asset.mimeType,
      byteSize: input.asset.bytes.length,
      bytes: input.asset.bytes,
      uploadedByDeviceId: input.deviceId,
    })
    .onConflictDoNothing({ target: [orgReceiptAssets.orgId, orgReceiptAssets.sha256] })
    .returning({ sha256: orgReceiptAssets.sha256 });
  return inserted.length ? "stored" : "exists";
}

/** An organization's asset as its canonical data URL, or null. */
export async function loadReceiptAsset(orgId: string, sha256: string): Promise<string | null> {
  if (!SHA256_HEX.test(sha256) || !(await receiptPresentationStorageAvailable())) return null;
  const [row] = await db
    .select({ mimeType: orgReceiptAssets.mimeType, bytes: orgReceiptAssets.bytes })
    .from(orgReceiptAssets)
    .where(and(eq(orgReceiptAssets.orgId, orgId), eq(orgReceiptAssets.sha256, sha256)))
    .limit(1);
  if (!row) return null;
  const dataUrl = receiptAssetDataUrl(row.mimeType, row.bytes);
  return sha256Hex(dataUrl) === sha256 ? dataUrl : null;
}

/** Which of the given references an organization already holds. */
export async function existingReceiptAssets(orgId: string, shas: string[]): Promise<Set<string>> {
  const wanted = [...new Set(shas.filter((s) => SHA256_HEX.test(s)))];
  if (!wanted.length || !(await receiptPresentationStorageAvailable())) return new Set();
  const rows = await db
    .select({ sha256: orgReceiptAssets.sha256 })
    .from(orgReceiptAssets)
    .where(and(eq(orgReceiptAssets.orgId, orgId), inArray(orgReceiptAssets.sha256, wanted)));
  return new Set(rows.map((row) => row.sha256));
}
