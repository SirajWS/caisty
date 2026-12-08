# RECEIPT.BRANDING.CLOUD.1 — Organization-wide receipt branding

Status (2026-12-08): implemented in Cloud, Business Portal and POS; **migration 050 APPLIED to LOCAL
STAGING 2026-12-08 ≈ 00:33 UTC** (§2a). Manual acceptance passed 2026-12-08 (after the §10 fix); completed. Nothing committed, pushed or deployed. Both financial readiness gates stay `false`.

## 1. What it does

- One authoritative branding per organization: logo, footer QR / image, footer text, promotional text.
- Managed by the organization **owner** in the Business Portal (Business → Receipt branding).
- Every POS device of the organization pulls it on startup and with every sync cycle, caches the last
  valid configuration for offline sales and uses it for **new receipts only**.
- Issued receipts keep their frozen presentation snapshot (049) — no backfill, no rewrite, no substitution.

## 2. Migration 050 (`drizzle/050_org_receipt_branding.sql`, down + `050_verify.sql`)

| Object | Purpose |
|---|---|
| `org_receipt_branding` | one row per org (PK `org_id`, FK `orgs` ON DELETE CASCADE), `version ≥ 1`, `logo_sha256` / `footer_image_sha256` (hex-64 or NULL), `footer_note` / `footer_promo_text` ≤ 500, `updated_by_customer_id`, `updated_at` |
| composite FKs | `(org_id, logo_sha256)` and `(org_id, footer_image_sha256)` → `org_receipt_assets(org_id, sha256)` (049): an image of another organization can never be referenced |
| `org_receipt_branding_versioning()` | BEFORE INSERT/UPDATE: insert must be version 1; update must keep the org and set version = old + 1; `updated_at = NOW()` |
| `org_receipt_branding_history` | append-only (049 `receipt_presentation_append_only()`), one row per version, written by a `SECURITY DEFINER` trigger (`search_path = public, pg_temp`) |
| `org_receipt_branding_no_delete()` | DELETE only through the org cascade; TRUNCATE refused |
| grants | `caisty_app`: SELECT, INSERT, UPDATE on branding; SELECT on history; no DELETE; functions revoked from PUBLIC |

No backfill: 050 creates empty tables. **Existing organizations are "not configured"** and every device
keeps its current local branding until the owner saves branding in the Portal (§6).

### Disposable verification (done)

Container `caisty-pg050-disposable` on an internal Docker network, restored from the pre-049 staging dump,
049 + 050 applied, `050_verify.sql`: owners, triggers, SECURITY DEFINER, privilege matrix and rolled-back
probes as expected; 0 branding rows after. Integration test `receiptBranding050.pg.integration.test.ts`
(7/7) against it as `caisty_app`: first save → v1 + history; concurrent first saves → exactly one winner;
v2 / v3 removal with history `[[1,A],[2,A],[3,null]]`, asset kept; tenant isolation (other org's image
refused by service and FK); `caisty_app` cannot delete, skip versions or write history; financial
fingerprint unchanged; cleanup via org cascade.

### Apply procedure (ONLY after explicit approval; local staging)

1. Backup outside both repos: `pg_dump -Fc` → `Desktop/caisty-backups/caisty-<ts>-pre050.dump`.
2. Restore check in a disposable `postgres:16-alpine` (`--network none`) → `pg_restore --exit-on-error` exit 0.
3. Financial fingerprint before (same queries as 049 §6c).
4. `psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f drizzle/050_org_receipt_branding.sql`
5. `psql -U caisty_migrator -d caisty -v ON_ERROR_STOP=1 -f drizzle/050_verify.sql`
6. Financial fingerprint after (must be identical); `org_receipt_branding` = 0 rows.
7. `docker restart caisty-cloud-api` (availability check is cached; no compose up) → `/health` 200.

Rollback: `050_org_receipt_branding.down.sql` (drops only the two new tables and three functions).

### 2a. Applied to LOCAL STAGING (2026-12-08)

1. Backup: `Desktop/caisty-backups/caisty-20261208-013157-pre050.dump` (1.06 MB) + `…-pre050-roles.sql` (no passwords).
2. Restore check (`postgres:16-alpine`, `--network none`): `pg_restore --exit-on-error` exit 0; all 51 tables
   identical (rows + content md5) to the live DB (only expected error: superuser role already exists).
3. Apply as `caisty_migrator`, one transaction → exit 0 (NOTICEs = `DROP TRIGGER IF EXISTS`).
4. `050_verify.sql`: run as the migrator, its `SET ROLE caisty_app` probes are not permitted, so it was rerun as the
   DB superuser (all probes rolled back) → exit 0. Owner `caisty_owner`; 6 triggers; history function SECURITY DEFINER
   with fixed search_path; `caisty_app` branding SELECT/INSERT/UPDATE, history SELECT only; probes refused as
   expected; 0 rows after.
5. Fingerprint before → after: only heartbeat tables changed (`devices`, `license_events` +1, `fiscal_configurations`);
   all receipt / financial / employee tables identical; R20261208-K19-0001 row and its presentation snapshot unchanged.
   Roles unchanged.
6. `docker restart caisty-cloud-api` → `/health` 200; no error-level logs; branding routes refuse no / invalid
   credentials (401 / 400 / 404). Authorized owner and device reads are part of the manual acceptance.

## 3. Cloud API

- `GET /portal/receipt-branding` — owner; `{ configured:false, version:0 }` or the current configuration.
- `PUT /portal/receipt-branding` — owner; `{ expectedVersion, logoSha256, footerImageSha256, footerNote, footerPromoText }`.
  400 `invalid_branding` (field / reason), 409 `version_conflict` (+ `current`, never overwrites),
  400 `asset_not_found` (not an image of this org), 503 `storage_unavailable` (050 missing).
- `POST /portal/receipt-branding/assets` — owner; canonical PNG / JPEG / WebP data URL ≤ 512 KiB, hash-checked,
  stored content-addressed in the 049 asset table (shared with receipt snapshots, deduplicated).
- `GET /pos/receipt-branding` — device credentials (headers), `Cache-Control: no-store`; organization from the device.
- The org always comes from the token / device; an `orgId` in a body is ignored. Non-owners: 403, no write.

## 4. Business Portal

`src/components/business/ReceiptBrandingSection.tsx` (under Business, after company details):
logo and QR image upload / change / remove, footer + promo text with counters, receipt preview (white paper
in light and dark mode, RTL-aware), version and last update, not-configured notice with the initialization
explanation, clear errors (format, size, lossless QR, conflict with "Load latest", forbidden, unavailable).
Save = upload new images → PUT with `expectedVersion`; on any failure the previous branding is unchanged.
EN / DE / FR / AR (`business.receiptBranding`).

### Image optimization (`src/lib/receipts/brandingImage.ts`)

- Format sniffed from magic bytes; only PNG / JPEG / WebP (SVG, GIF, … rejected with a message).
- ≤ 512 KiB per stored asset; an image that fits is stored **byte-for-byte**.
- Logo: scaled down (never up) to 576 px (80 mm @ 203 dpi; 58 mm is a subset), aspect ratio and alpha
  kept, PNG; WebP (0.92 / 0.85) only if PNG cannot fit; else rejected.
- Footer QR / image: **lossless only** — a lossless PNG of the same pixels, or an integer reduction where every
  k×k block is one colour (QR modules and quiet zone keep exact geometry), verified by decoding the result,
  scaling it back and comparing every pixel with the original. Otherwise rejected (never blurred).

## 5. POS

- `src/cloud/cloudReceiptBranding.js`: cache `caisty.receiptBranding.v1` (bound to the activated device id),
  applied only when the version is newer **and** all images were downloaded and hash-verified; re-checked
  before writing so a slower stale response cannot overwrite a newer version; storage quota / headroom
  failures are reported (`getReceiptBrandingSyncState`) and the previous branding stays.
- `src/sync/syncReceiptBranding.js`: pull on startup (`syncAll`) and in every `runSyncCycle` (never blocks it).
- `getEffectiveStoreProfile`: when Cloud branding is cached, logo / footer image / footer texts come from it
  (QR mode `upload`, no local fallback for a removed image); identity, currency, tax, printer and paper unchanged.
- Checkout freezes the references as before (049); Cloud-held images are not retained again.
- Settings (Cloud-activated device): branding fields and the logo / QR card are replaced by a Cloud-managed
  notice (status, current images, "Open Business Portal"). Printer, paper width, scanner and cash drawer stay
  device-specific. Settings save now reports storage failures (`saveStoreProfileChecked`) instead of
  swallowing them; previous settings stay.

## 6. Explicit initialization (existing organizations)

Nothing is selected automatically (neither K19's nor K20's branding).

1. Until the owner saves in the Portal, every device keeps printing its current local branding.
2. The owner opens Business → Receipt branding, uploads the chosen logo / QR image (the current images are
   visible read-only in each device's Settings) and texts, checks the preview and saves → version 1.
3. Devices apply version 1 on their next sync (startup or cycle) — for new receipts only.

## 7. Historical receipt R20261208-K19-0001

Unchanged (no write to its snapshot). Its references `50cbc463…` (logo, 842,568 bytes) and `a8070182…`
(footer image, 1,166,778 bytes) exceed the 512 KiB asset limit (049 CHECK). **The exact original bytes cannot
be preserved in Cloud safely without raising that limit** (a migration change); a smaller re-encoding would have
a different hash and would not be the original. They remain available only on K19 while K19's local settings keep
those images. Branding initialization does not touch K19's local settings (they are only hidden in the UI).

## 8. Limitations

- QR readability is guaranteed by exact pixel equivalence, not by decoding the QR (no decoder dependency added;
  adding e.g. jsQR needs approval).
- The POS "auto QR from link" mode is not Cloud-managed; Cloud branding uses an uploaded QR / image.
- Portal and POS are owner-only for writes; there is no separate "administrator" role in the Portal.
- Devices pick up changes on their next sync, not instantly.
- 050 is not applied to staging; until then the Portal shows "not available" and devices keep local branding.

## 9. Practical acceptance (after 050 is applied; no test sale without approval)

1. Portal (owner): Business → Receipt branding shows "not configured"; devices still print local branding.
2. Upload a logo (> 576 px wide) → note shows scaled size; upload an oversized QR PNG → "reduced losslessly
   (verified)" or a clear rejection; try an SVG → rejected.
3. Save → version 1. On K19 and K20 restart / wait for sync → Settings shows "version 1", branding fields locked,
   Portal link; printer / paper settings still editable.
4. Receipt preview (template) on both stations shows the same logo / QR / texts.
5. Remove the logo in the Portal → version 2 → devices show no logo (not their old local one).
6. Two browser tabs: save in one, then in the other → conflict message, "Load latest", no overwrite.
7. Open R20261208-K19-0001 on K19 and K20: unchanged presentation (K20 still shows no images; never the new branding).
8. With approval only: one test sale per station → receipt carries the version's hashes; totals unchanged.

## 10. Manual acceptance 1 (2026-12-08) — failed; root cause and fix (POS only)

Receipt R20261208-K19-0002 (K19, 01:40:44) froze K19's **local** branding (logo `50cbc463…`, footer image
`a8070182…`, local texts) although Portal version 1 existed (01:38:52). K20's preview was correct.

- Root cause (capture / stale): POS applied Cloud branding only when the configuration **and both images** could
  be stored. K19's localStorage is at 3.99 M chars (2.68 M are its old local images in settings); adding the images
  crossed the 4.0 M safety ceiling → `storage_headroom` (an earlier attempt: slow download → `deferred`), nothing
  was applied and checkout silently fell back to local branding. Rendering was correct (it shows the frozen snapshot).
- Fix: the configuration (version, image references, texts) is always applied and cached; checkout freezes the
  references from it (`logoSha256` / `footerImageSha256`), independent of image bytes. Images are stored when they
  fit, otherwise kept in memory and re-downloaded on every pull (same version → `images_completed`). Preview and
  checkout read the same effective profile. Settings shows a notice when images are not stored on the device.
- Second defect (rendering on the selling device): receipts issued before Cloud branding now also match the
  device's own local images by hash, so K19 still shows K19-0001 / 0002 with their original images.
- Stations after the fix: K19 version 1 (config stored, images in memory) and K20 version 1 (images stored) both
  freeze `474b072d…` / `fd690236…` and the Portal texts. K19-0001 / 0002 unchanged (frozen local branding,
  images visible only on K19). K17 / K18: dev origins not identified — not verified.
